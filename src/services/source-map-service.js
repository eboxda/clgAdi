"use strict";

const { isAllowedNavigationUrl } = require("../shared/validation");

const SOURCE_MAP_COMMENT_RE = /\/\/[#@]\s*sourceMappingURL=([^\s'"]+)\s*$|\/\*[#@]\s*sourceMappingURL=([^\s*'"]+)\s*\*\/\s*$/im;

/**
 * Extracts a sourceMappingURL directive from HTTP headers or JS/CSS source text.
 * @param {string} sourceText
 * @param {string} [headerValue=""]
 * @returns {string}
 */
function detectSourceMapUrl(sourceText, headerValue = "") {
  if (typeof headerValue === "string" && headerValue.trim()) {
    return headerValue.trim();
  }
  if (typeof sourceText !== "string" || !sourceText) return "";
  const tail = sourceText.slice(-2048);
  const match = tail.match(SOURCE_MAP_COMMENT_RE);
  return match ? (match[1] || match[2] || "").trim() : "";
}

/**
 * Resolves a source map reference strictly as a safe HTTP(S) URL or inline base64 JSON data URI.
 * Never allows file:, javascript:, or other local/unsafe schemes.
 * @param {string} rawMapRef
 * @param {string} scriptUrl
 * @returns {{ kind: "inline" | "remote" | "unsupported" | "none", url?: string, data?: string, reason?: string }}
 */
function resolveSourceMapReference(rawMapRef, scriptUrl) {
  const ref = String(rawMapRef || "").trim();
  if (!ref) return { kind: "none" };

  if (/^data:application\/json[^,]*;base64,/i.test(ref)) {
    const commaIdx = ref.indexOf(",");
    const base64 = commaIdx >= 0 ? ref.slice(commaIdx + 1) : "";
    if (!base64 || base64.length > 6 * 1024 * 1024) {
      return { kind: "unsupported", reason: "Inline source map is empty or exceeds size limit." };
    }
    return { kind: "inline", data: Buffer.from(base64, "base64").toString("utf8") };
  }

  try {
    const resolved = new URL(ref, scriptUrl).toString();
    if (!isAllowedNavigationUrl(resolved)) {
      return { kind: "unsupported", reason: "Blocked unsafe source map protocol." };
    }
    return { kind: "remote", url: resolved };
  } catch {
    return { kind: "unsupported", reason: "Source map URL could not be resolved." };
  }
}

/**
 * Parses a v3 source map JSON safely and returns embedded source entries when available.
 * @param {string} jsonText
 * @returns {{ ok: boolean, sources?: Array<{ path: string, hasContent: boolean, content: string }>, error?: string }}
 */
function parseSourceMap(jsonText) {
  if (typeof jsonText !== "string" || !jsonText.trim()) {
    return { ok: false, error: "Empty source map payload." };
  }
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.sources)) {
      return { ok: false, error: "Invalid source map structure (missing sources array)." };
    }
    const contents = Array.isArray(parsed.sourcesContent) ? parsed.sourcesContent : [];
    const sources = parsed.sources.slice(0, 200).map((srcPath, idx) => {
      const content = typeof contents[idx] === "string" ? contents[idx] : "";
      return {
        path: String(srcPath || `source-${idx + 1}`),
        hasContent: content.length > 0,
        content
      };
    });
    return { ok: true, sources };
  } catch {
    return { ok: false, error: "Source map is not valid JSON." };
  }
}

module.exports = {
  detectSourceMapUrl,
  resolveSourceMapReference,
  parseSourceMap
};
