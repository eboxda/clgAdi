"use strict";

const { SENSITIVE_HEADERS } = require("./constants");

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "api_key",
  "apikey",
  "key",
  "password",
  "passwd",
  "secret",
  "sig",
  "signature",
  "auth"
]);

/**
 * Returns true if the HTTP header name commonly carries credentials or session secrets.
 * @param {unknown} headerName
 * @returns {boolean}
 */
function isSensitiveHeader(headerName) {
  if (typeof headerName !== "string") return false;
  const normalized = headerName.trim().toLowerCase();
  return SENSITIVE_HEADERS.has(normalized) || normalized.includes("secret") || normalized.includes("password");
}

/**
 * Redacts sensitive HTTP header values unless the user explicitly opted out.
 * @param {Record<string, unknown> | null | undefined} headers
 * @param {{ redact?: boolean }} [options]
 * @returns {Record<string, string>}
 */
function redactHeaders(headers, { redact = true } = {}) {
  const result = {};
  if (!headers || typeof headers !== "object") return result;

  for (const [key, value] of Object.entries(headers)) {
    const stringVal = Array.isArray(value) ? value.join(", ") : String(value ?? "");
    if (redact && isSensitiveHeader(key)) {
      result[key] = "[REDACTED]";
    } else {
      result[key] = stringVal;
    }
  }
  return result;
}

/**
 * Redacts obviously sensitive query parameter values for logs/manifests.
 * Leaves non-sensitive parameters intact.
 * @param {unknown} rawUrl
 * @returns {string}
 */
function redactUrlQuery(rawUrl) {
  if (typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl);
    for (const key of parsed.searchParams.keys()) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "[REDACTED]");
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

module.exports = {
  isSensitiveHeader,
  redactHeaders,
  redactUrlQuery
};
