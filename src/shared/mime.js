"use strict";

const MIME_EXTENSIONS = Object.freeze({
  "text/html": ".html",
  "application/xhtml+xml": ".xhtml",
  "text/css": ".css",
  "text/javascript": ".js",
  "application/javascript": ".js",
  "application/x-javascript": ".js",
  "text/ecmascript": ".js",
  "application/ecmascript": ".js",
  "application/json": ".json",
  "application/ld+json": ".json",
  "application/xml": ".xml",
  "text/xml": ".xml",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
  "image/avif": ".avif",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
  "application/font-woff": ".woff",
  "application/font-woff2": ".woff2",
  "font/ttf": ".ttf",
  "application/x-font-ttf": ".ttf",
  "font/otf": ".otf",
  "application/vnd.ms-fontobject": ".eot",
  "audio/mpeg": ".mp3",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/webm": ".weba",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/ogg": ".ogv",
  "application/wasm": ".wasm",
  "application/pdf": ".pdf"
});

/**
 * Strips parameters (e.g. "; charset=utf-8") and lowercases a MIME type.
 * @param {unknown} rawMime
 * @returns {string}
 */
function normalizeMimeType(rawMime) {
  if (typeof rawMime !== "string") return "";
  return rawMime.split(";")[0].trim().toLowerCase();
}

/**
 * Returns a standard file extension (including leading dot) for a MIME type.
 * @param {unknown} rawMime
 * @returns {string}
 */
function extensionForMime(rawMime) {
  const mime = normalizeMimeType(rawMime);
  return MIME_EXTENSIONS[mime] || "";
}

/**
 * Extracts a lowercase file extension from a URL pathname, if valid.
 * @param {unknown} rawUrl
 * @returns {string}
 */
function extensionFromUrl(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  try {
    const pathname = new URL(rawUrl).pathname;
    const match = pathname.match(/(\.[a-z0-9]{1,10})$/i);
    return match ? match[1].toLowerCase() : "";
  } catch {
    return "";
  }
}

/**
 * Classifies a resource into html, css, js, images, fonts, media, or other.
 * Priority: normalized MIME -> CDP resourceType -> URL extension.
 * @param {{ mimeType?: string, resourceType?: string, url?: string }} info
 * @returns {"html" | "css" | "js" | "images" | "fonts" | "media" | "other"}
 */
function classifyResource({ mimeType = "", resourceType = "", url = "" } = {}) {
  const mime = normalizeMimeType(mimeType);
  const type = String(resourceType || "").toLowerCase();
  const ext = extensionFromUrl(url);

  if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
  if (mime === "text/css") return "css";
  if (/(?:javascript|ecmascript)/.test(mime)) return "js";
  if (mime.startsWith("image/")) return "images";
  if (mime.startsWith("font/") || /font|woff|truetype|opentype/.test(mime)) return "fonts";
  if (mime.startsWith("audio/") || mime.startsWith("video/")) return "media";

  if (type === "document") return "html";
  if (type === "stylesheet") return "css";
  if (type === "script") return "js";
  if (type === "image") return "images";
  if (type === "font") return "fonts";
  if (type === "media") return "media";

  if ([".html", ".htm", ".xhtml"].includes(ext)) return "html";
  if (ext === ".css") return "css";
  if ([".js", ".mjs", ".cjs"].includes(ext)) return "js";
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".avif", ".bmp"].includes(ext)) return "images";
  if ([".woff2", ".woff", ".ttf", ".otf", ".eot"].includes(ext)) return "fonts";
  if ([".mp3", ".ogg", ".wav", ".weba", ".mp4", ".webm", ".ogv", ".m4a"].includes(ext)) return "media";

  return "other";
}

/**
 * Checks if a MIME type represents textual content suitable for code viewing.
 * @param {unknown} rawMime
 * @returns {boolean}
 */
function isTextMime(rawMime) {
  const mime = normalizeMimeType(rawMime);
  if (!mime) return false;
  return (
    mime.startsWith("text/") ||
    mime === "image/svg+xml" ||
    /(?:javascript|ecmascript|json|xml|graphql|source-map)/.test(mime)
  );
}

module.exports = {
  normalizeMimeType,
  extensionForMime,
  extensionFromUrl,
  classifyResource,
  isTextMime
};
