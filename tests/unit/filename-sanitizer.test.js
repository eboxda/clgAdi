"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const {
  sanitizeFilename,
  filenameFromUrl,
  ensureUniqueFilename,
  resolveSafePath
} = require("../../src/shared/filename-sanitizer");

describe("filename-sanitizer", () => {
  it("strips Windows illegal chars, control bytes, and trailing dots", () => {
    assert.equal(sanitizeFilename('bad<>:"|?*\x01name.txt.. '), "bad________name.txt");
  });

  it("neutralizes path traversal sequences", () => {
    assert.equal(sanitizeFilename("../../../Windows/System32/evil.dll"), "evil.dll");
    assert.equal(sanitizeFilename("..\\..\\secret.txt"), "secret.txt");
    assert.equal(sanitizeFilename(".."), "resource.bin");
  });

  it("prefixes Windows reserved device names", () => {
    assert.equal(sanitizeFilename("CON"), "_CON");
    assert.equal(sanitizeFilename("nul.txt"), "_nul.txt");
    assert.equal(sanitizeFilename("COM1.js"), "_COM1.js");
    assert.equal(sanitizeFilename("LPT9.css"), "_LPT9.css");
  });

  it("derives safe filenames from URLs and infers MIME extension when missing", () => {
    assert.equal(
      filenameFromUrl("https://cdn.example.com/assets/app.min.js?v=123", "application/javascript"),
      "app.min.js"
    );
    assert.equal(
      filenameFromUrl("https://cdn.example.com/image/get?id=42", "image/webp"),
      "get.webp"
    );
  });

  it("produces deterministic collision-free filenames (case-insensitive)", () => {
    const used = new Set();
    const first = ensureUniqueFilename("styles.css", "https://a.example/styles.css", used);
    const second = ensureUniqueFilename("STYLES.css", "https://b.example/styles.css", used);
    assert.equal(first, "styles.css");
    assert.notEqual(second.toLowerCase(), first.toLowerCase());
    assert.match(second, /^STYLES-[a-f0-9]{8}\.css$/);
  });

  it("blocks paths escaping export root directory", () => {
    const root = path.join(os.tmpdir(), "wsi-export-test");
    const okPath = resolveSafePath(root, "css", "app.css");
    assert.ok(okPath.startsWith(path.resolve(root) + path.sep));
    assert.throws(() => resolveSafePath(root, "..", "outside.txt"), /unsafe path/i);
    assert.throws(() => resolveSafePath(root, "css", "..", "..", "evil.exe"), /unsafe path/i);
  });
});
