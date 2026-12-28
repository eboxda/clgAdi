"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  isAllowedNavigationUrl,
  isSafeExternalUrl,
  isPermittedTabUrl,
  normalizeAddressInput,
  assertTabId,
  assertBounds,
  assertZoomPayload,
  sanitizeTitle,
  sanitizeFaviconUrl
} = require("../../src/shared/validation");

describe("URL validation", () => {
  it("allows http and https navigation URLs", () => {
    assert.equal(isAllowedNavigationUrl("https://example.com/path?a=1"), true);
    assert.equal(isAllowedNavigationUrl("http://localhost:8080/test"), true);
    assert.equal(isSafeExternalUrl("https://example.com"), true);
  });

  it("rejects dangerous or unsupported schemes", () => {
    for (const bad of [
      "javascript:alert(1)",
      "file:///C:/Windows/win.ini",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "chrome://settings",
      "devtools://devtools/bundled/inspector.html",
      "ftp://example.com/file",
      ""
    ]) {
      assert.equal(isAllowedNavigationUrl(bad), false, `should reject ${bad}`);
      assert.equal(isSafeExternalUrl(bad), false, `should reject external ${bad}`);
    }
  });

  it("permits about:blank only inside tabs", () => {
    assert.equal(isPermittedTabUrl("about:blank"), true);
    assert.equal(isAllowedNavigationUrl("about:blank"), false);
  });
});

describe("normalizeAddressInput", () => {
  it("treats empty input as about:blank", () => {
    assert.deepEqual(normalizeAddressInput("   "), {
      ok: true,
      url: "about:blank",
      kind: "blank"
    });
  });

  it("normalizes bare domains to https and localhost to http", () => {
    assert.deepEqual(normalizeAddressInput("example.com"), {
      ok: true,
      url: "https://example.com/",
      kind: "url"
    });
    assert.deepEqual(normalizeAddressInput("localhost:3000/app"), {
      ok: true,
      url: "http://localhost:3000/app",
      kind: "url"
    });
  });

  it("falls back to search engine for plain search text", () => {
    const res = normalizeAddressInput("electron webcontentsview security");
    assert.equal(res.ok, true);
    assert.equal(res.kind, "search");
    assert.equal(res.url, "https://duckduckgo.com/?q=electron%20webcontentsview%20security");
  });

  it("blocks javascript:, file:, data:, and ftp:// inputs", () => {
    assert.equal(normalizeAddressInput("javascript:alert(1)").ok, false);
    assert.equal(normalizeAddressInput("file:///etc/passwd").ok, false);
    assert.equal(normalizeAddressInput("data:text/html,hi").ok, false);
    assert.equal(normalizeAddressInput("ftp://example.com").ok, false);
    assert.equal(normalizeAddressInput("mailto:test@example.com").ok, false);
  });
});

describe("IPC argument assertions", () => {
  it("validates tab IDs strictly", () => {
    assert.equal(assertTabId(1), 1);
    assert.equal(assertTabId("42"), 42);
    assert.throws(() => assertTabId(0), TypeError);
    assert.throws(() => assertTabId(-5), TypeError);
    assert.throws(() => assertTabId(1.5), TypeError);
    assert.throws(() => assertTabId("abc"), TypeError);
  });

  it("clamps and rounds viewport bounds", () => {
    assert.deepEqual(assertBounds({ x: 10.4, y: -5, width: 800.7, height: 600.2 }), {
      x: 10,
      y: 0,
      width: 801,
      height: 600
    });
    assert.throws(() => assertBounds(null), TypeError);
    assert.throws(() => assertBounds({ x: NaN, y: 0, width: 100, height: 100 }), TypeError);
  });

  it("validates and clamps zoom commands", () => {
    assert.deepEqual(assertZoomPayload("in"), { action: "in" });
    assert.deepEqual(assertZoomPayload({ action: "set", factor: 99 }), { action: "set", factor: 5 });
    assert.deepEqual(assertZoomPayload({ action: "set", factor: 0.01 }), { action: "set", factor: 0.25 });
    assert.throws(() => assertZoomPayload("invalid"), TypeError);
  });

  it("sanitizes titles and favicons safely", () => {
    assert.equal(sanitizeTitle("Hello\x00World\n"), "Hello World");
    assert.equal(sanitizeFaviconUrl("https://example.com/favicon.ico"), "https://example.com/favicon.ico");
    assert.equal(sanitizeFaviconUrl("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
    assert.equal(sanitizeFaviconUrl("javascript:alert(1)"), "");
    assert.equal(sanitizeFaviconUrl("data:image/svg+xml;base64,PHN2Zz4="), "");
  });
});
