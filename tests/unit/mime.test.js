"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeMimeType,
  extensionForMime,
  extensionFromUrl,
  classifyResource,
  isTextMime
} = require("../../src/shared/mime");

describe("MIME normalization and resource classification", () => {
  it("normalizes MIME types by stripping charset parameters", () => {
    assert.equal(normalizeMimeType("Text/CSS; charset=UTF-8"), "text/css");
    assert.equal(extensionForMime("application/javascript; charset=utf-8"), ".js");
    assert.equal(extensionForMime("font/woff2"), ".woff2");
  });

  it("extracts extensions safely from URLs ignoring query/hash", () => {
    assert.equal(extensionFromUrl("https://example.com/a/logo.PNG?size=2#top"), ".png");
    assert.equal(extensionFromUrl("https://example.com/no-ext"), "");
  });

  it("classifies resources into standard export categories", () => {
    assert.equal(classifyResource({ mimeType: "text/html; charset=utf-8" }), "html");
    assert.equal(classifyResource({ mimeType: "text/css" }), "css");
    assert.equal(classifyResource({ mimeType: "application/javascript" }), "js");
    assert.equal(classifyResource({ mimeType: "image/svg+xml" }), "images");
    assert.equal(classifyResource({ mimeType: "font/woff2" }), "fonts");
    assert.equal(classifyResource({ mimeType: "video/mp4" }), "media");
    assert.equal(classifyResource({ resourceType: "Stylesheet", url: "https://x.test/theme" }), "css");
    assert.equal(classifyResource({ url: "https://x.test/bundle.mjs?v=9" }), "js");
    assert.equal(classifyResource({ mimeType: "application/octet-stream", url: "https://x.test/data.bin" }), "other");
  });

  it("identifies text MIME types correctly", () => {
    assert.equal(isTextMime("text/css"), true);
    assert.equal(isTextMime("application/json"), true);
    assert.equal(isTextMime("image/svg+xml"), true);
    assert.equal(isTextMime("image/png"), false);
    assert.equal(isTextMime("font/woff2"), false);
  });
});
