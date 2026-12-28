"use strict";

const path = require("node:path");
const crypto = require("node:crypto");
const { LIMITS, WINDOWS_RESERVED_NAMES } = require("./constants");
const { extensionForMime, extensionFromUrl } = require("./mime");

const ILLEGAL_WIN_CHARS_RE = /[<>:"/\\|?*\x00-\x1F\x7F]/g;

/**
 * Produces a short deterministic hex digest for URL collision disambiguation.
 * @param {string} value
 * @returns {string}
 */
function shortHash(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 8);
}

/**
 * Splits a filename into base name and extension, preserving a safe dot-extension.
 * @param {string} name
 * @returns {{ base: string, ext: string }}
 */
function splitNameAndExt(name) {
  const lastDot = name.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === name.length - 1) {
    return { base: name, ext: "" };
  }
  const ext = name.slice(lastDot);
  if (ext.length > 16 || /[^a-z0-9.]/i.test(ext)) {
    return { base: name, ext: "" };
  }
  return { base: name.slice(0, lastDot), ext: ext.toLowerCase() };
}

/**
 * Sanitizes an untrusted filename for Windows/POSIX filesystems.
 * Neutralizes traversal tokens, reserved Windows device names, trailing dots/spaces, and illegal chars.
 * @param {unknown} rawName
 * @param {string} [fallback="resource.bin"]
 * @returns {string}
 */
function sanitizeFilename(rawName, fallback = "resource.bin") {
  let candidate = typeof rawName === "string" ? rawName : "";

  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    // Keep original if percent-encoding is malformed
  }

  // Normalize slashes and take only the leaf component (defeats path traversal)
  candidate = candidate.replace(/\\/g, "/");
  candidate = candidate.split("/").pop() || "";

  // Remove illegal Windows characters and control bytes
  candidate = candidate.replace(ILLEGAL_WIN_CHARS_RE, "_");

  // Strip leading/trailing dots and whitespace
  candidate = candidate.replace(/^[\s.]+|[\s.]+$/g, "");

  // Reject traversal leftovers
  if (!candidate || candidate === "." || candidate === "..") {
    candidate = fallback;
  }

  const parts = splitNameAndExt(candidate);
  let base = parts.base.replace(/^[\s.]+|[\s.]+$/g, "") || "resource";
  const ext = parts.ext;

  // Neutralize Windows reserved device names (e.g., CON, NUL, COM1, LPT1)
  if (WINDOWS_RESERVED_NAMES.has(base.toUpperCase())) {
    base = `_${base}`;
  }

  // Enforce safe maximum length while keeping extension intact
  const maxBaseLen = Math.max(8, LIMITS.MAX_FILENAME_LENGTH - ext.length);
  if (base.length > maxBaseLen) {
    base = base.slice(0, maxBaseLen).replace(/[\s.]+$/g, "");
  }

  const finalName = `${base}${ext}`;
  return finalName || fallback;
}

/**
 * Derives a safe filename from a resource URL and MIME type.
 * @param {string} rawUrl
 * @param {string} [mimeType=""]
 * @param {string} [fallbackBase="resource"]
 * @returns {string}
 */
function filenameFromUrl(rawUrl, mimeType = "", fallbackBase = "resource") {
  let leaf = "";
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    leaf = segments.length > 0 ? segments[segments.length - 1] : fallbackBase;
  } catch {
    leaf = fallbackBase;
  }

  const sanitized = sanitizeFilename(leaf, `${fallbackBase}.bin`);
  const { base, ext } = splitNameAndExt(sanitized);
  if (ext) return sanitized;

  const inferredExt = extensionFromUrl(rawUrl) || extensionForMime(mimeType) || ".bin";
  return sanitizeFilename(`${base}${inferredExt}`, `${fallbackBase}${inferredExt}`);
}

/**
 * Ensures uniqueness of a sanitized filename within a tracking Set.
 * If already used, appends a deterministic short hash derived from sourceUrl.
 * @param {string} filename
 * @param {string} sourceUrl
 * @param {Set<string>} usedLowerNames
 * @returns {string}
 */
function ensureUniqueFilename(filename, sourceUrl, usedLowerNames) {
  const safe = sanitizeFilename(filename);
  const key = safe.toLowerCase();
  if (!usedLowerNames.has(key)) {
    usedLowerNames.add(key);
    return safe;
  }

  const { base, ext } = splitNameAndExt(safe);
  const digest = shortHash(sourceUrl);
  let candidate = sanitizeFilename(`${base}-${digest}${ext}`);
  let counter = 2;

  while (usedLowerNames.has(candidate.toLowerCase())) {
    candidate = sanitizeFilename(`${base}-${digest}-${counter}${ext}`);
    counter += 1;
  }

  usedLowerNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Resolves a relative path inside rootDir and throws if it escapes rootDir (path traversal defense).
 * @param {string} rootDir
 * @param {...string} segments
 * @returns {string}
 */
function resolveSafePath(rootDir, ...segments) {
  if (typeof rootDir !== "string" || !rootDir.trim()) {
    throw new TypeError("Export root directory must be a non-empty string.");
  }
  const resolvedRoot = path.resolve(rootDir);
  const safeSegments = segments.map(seg => {
    if (typeof seg !== "string") {
      throw new TypeError("Path segment must be a string.");
    }
    return seg;
  });
  const target = path.resolve(resolvedRoot, ...safeSegments);
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;

  if (target !== resolvedRoot && !target.startsWith(rootPrefix)) {
    throw new Error("Blocked unsafe path outside the target directory.");
  }
  return target;
}

module.exports = {
  shortHash,
  sanitizeFilename,
  filenameFromUrl,
  ensureUniqueFilename,
  resolveSafePath
};
