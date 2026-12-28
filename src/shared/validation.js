"use strict";

const { ALLOWED_WEB_PROTOCOLS, DEFAULTS, LIMITS } = require("./constants");

const DANGEROUS_SCHEME_RE = /^(?:javascript|vbscript|data|file|blob|chrome|devtools|electron):/i;
const LIKELY_DOMAIN_RE = /^(?:localhost|(?:[a-z0-9-]+\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?(?:[/?#].*)?$/i;

/**
 * Checks whether a URL string uses strictly allowed HTTP/HTTPS protocols.
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
function isAllowedNavigationUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > LIMITS.MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_WEB_PROTOCOLS.includes(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * Checks whether a URL is safe to hand off to shell.openExternal.
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
function isSafeExternalUrl(rawUrl) {
  return isAllowedNavigationUrl(rawUrl);
}

/**
 * Checks whether a URL is permitted inside an inspected WebContentsView tab.
 * Allows HTTP/HTTPS and internal about:blank.
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
function isPermittedTabUrl(rawUrl) {
  if (rawUrl === "about:blank") return true;
  return isAllowedNavigationUrl(rawUrl);
}

/**
 * Converts user address-bar input into a validated HTTP/HTTPS URL or search fallback.
 * Rejects dangerous schemes (javascript:, file:, data:, etc.).
 * @param {unknown} input
 * @param {string} [searchTemplate]
 * @returns {{ ok: boolean, url?: string, kind?: "url" | "search" | "blank", error?: string }}
 */
function normalizeAddressInput(input, searchTemplate = DEFAULTS.SEARCH_ENGINE_TEMPLATE) {
  if (typeof input !== "string") {
    return { ok: false, error: "Address input must be text." };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: true, url: "about:blank", kind: "blank" };
  }

  if (trimmed.length > LIMITS.MAX_URL_LENGTH) {
    return { ok: false, error: `Address exceeds maximum length of ${LIMITS.MAX_URL_LENGTH} characters.` };
  }

  if (trimmed === "about:blank") {
    return { ok: true, url: "about:blank", kind: "blank" };
  }

  if (DANGEROUS_SCHEME_RE.test(trimmed)) {
    return { ok: false, error: "Only HTTP and HTTPS websites are permitted." };
  }

  // Explicit scheme present (e.g. https://, http://, ftp://)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (!ALLOWED_WEB_PROTOCOLS.includes(parsed.protocol)) {
        return { ok: false, error: `Unsupported protocol "${parsed.protocol}". Use http:// or https://.` };
      }
      return { ok: true, url: parsed.toString(), kind: "url" };
    } catch {
      return { ok: false, error: "The entered URL is not valid." };
    }
  }

  // Reject other explicit unknown schemes like "mailto:foo"
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}):\d+/i.test(trimmed)) {
    return { ok: false, error: "Only HTTP and HTTPS URLs or search queries are supported." };
  }

  // No whitespace and looks like a host/domain/IP/localhost
  if (!/\s/.test(trimmed) && LIKELY_DOMAIN_RE.test(trimmed)) {
    const scheme = /^(?:localhost|127\.0\.0\.1|\[\:\:1\])(?::\d+)?(?:[/?#]|$)/i.test(trimmed)
      ? "http://"
      : "https://";
    try {
      const parsed = new URL(`${scheme}${trimmed}`);
      if (!ALLOWED_WEB_PROTOCOLS.includes(parsed.protocol)) {
        return { ok: false, error: "Only HTTP and HTTPS URLs are supported." };
      }
      return { ok: true, url: parsed.toString(), kind: "url" };
    } catch {
      // Fall through to search
    }
  }

  // Search fallback
  const safeTemplate = typeof searchTemplate === "string" && searchTemplate.includes("{query}") && isAllowedNavigationUrl(searchTemplate.replace("{query}", "test"))
    ? searchTemplate
    : DEFAULTS.SEARCH_ENGINE_TEMPLATE;
  const searchUrl = safeTemplate.replace("{query}", encodeURIComponent(trimmed));
  return { ok: true, url: searchUrl, kind: "search" };
}

/**
 * Validates a tab identifier (strict positive integer).
 * @param {unknown} value
 * @returns {number}
 */
function assertTabId(value) {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new TypeError("Invalid tab identifier.");
  }
  return num;
}

/**
 * Validates viewport bounds sent from renderer ResizeObserver.
 * @param {unknown} raw
 * @returns {{ x: number, y: number, width: number, height: number }}
 */
function assertBounds(raw) {
  if (!raw || typeof raw !== "object") {
    throw new TypeError("Viewport bounds must be an object.");
  }
  const fields = ["x", "y", "width", "height"];
  const out = {};
  for (const field of fields) {
    const val = Number(raw[field]);
    if (!Number.isFinite(val)) {
      throw new TypeError(`Invalid viewport bound "${field}".`);
    }
    const clamped = Math.max(0, Math.min(16384, Math.round(val)));
    out[field] = clamped;
  }
  return out;
}

/**
 * Validates and clamps a browser zoom factor or zoom action.
 * @param {unknown} value
 * @returns {{ action: "in" | "out" | "reset" | "set", factor?: number }}
 */
function assertZoomPayload(value) {
  if (typeof value === "string" && ["in", "out", "reset"].includes(value)) {
    return { action: value };
  }
  if (value && typeof value === "object" && typeof value.action === "string") {
    if (["in", "out", "reset"].includes(value.action)) {
      return { action: value.action };
    }
    if (value.action === "set") {
      const factor = Number(value.factor);
      if (!Number.isFinite(factor)) throw new TypeError("Invalid zoom factor.");
      return {
        action: "set",
        factor: Math.max(LIMITS.MIN_ZOOM_FACTOR, Math.min(LIMITS.MAX_ZOOM_FACTOR, factor))
      };
    }
  }
  throw new TypeError("Invalid zoom command.");
}

/**
 * Sanitizes a page title for safe display and storage.
 * @param {unknown} rawTitle
 * @returns {string}
 */
function sanitizeTitle(rawTitle) {
  if (typeof rawTitle !== "string") return "";
  return rawTitle.replace(/[\x00-\x1F\x7F]/g, " ").trim().slice(0, LIMITS.MAX_TITLE_LENGTH);
}

/**
 * Validates a favicon URL (http/https or size-capped safe data:image/*).
 * @param {unknown} rawUrl
 * @returns {string}
 */
function sanitizeFaviconUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > LIMITS.MAX_FAVICON_LENGTH) return "";
  if (isAllowedNavigationUrl(trimmed)) return trimmed;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return "";
}

/**
 * Validates clipboard text input.
 * @param {unknown} text
 * @returns {string}
 */
function assertClipboardText(text) {
  if (typeof text !== "string") {
    throw new TypeError("Clipboard payload must be text.");
  }
  if (text.length > LIMITS.MAX_CLIPBOARD_LENGTH) {
    throw new RangeError("Clipboard payload exceeds size limit.");
  }
  return text;
}

module.exports = {
  isAllowedNavigationUrl,
  isSafeExternalUrl,
  isPermittedTabUrl,
  normalizeAddressInput,
  assertTabId,
  assertBounds,
  assertZoomPayload,
  sanitizeTitle,
  sanitizeFaviconUrl,
  assertClipboardText
};
