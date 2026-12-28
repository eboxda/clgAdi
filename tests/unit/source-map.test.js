"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  detectSourceMapUrl,
  resolveSourceMapReference,
  parseSourceMap
} = require("../../src/services/source-map-service");

describe("source-map-service", () => {
  it("detects sourceMappingURL from headers or JS/CSS comments", () => {
    assert.equal(detectSourceMapUrl("console.log(1);", "app.js.map"), "app.js.map");
    assert.equal(detectSourceMapUrl("console.log(1);\n//# sourceMappingURL=bundle.js.map"), "bundle.js.map");
    assert.equal(detectSourceMapUrl("body{color:red}\n/*# sourceMappingURL=style.css.map */"), "style.css.map");
  });

  it("blocks unsafe file: source map references", () => {
    const res = resolveSourceMapReference("file:///C:/secret.map", "https://example.com/app.js");
    assert.equal(res.kind, "unsupported");
  });

  it("resolves inline base64 source maps and relative remote URLs", () => {
    const rawMap = JSON.stringify({
      version: 3,
      sources: ["src/index.js"],
      sourcesContent: ["console.log('original');"]
    });
    const dataUrl = `data:application/json;base64,${Buffer.from(rawMap, "utf8").toString("base64")}`;
    const inline = resolveSourceMapReference(dataUrl, "https://example.com/app.js");
    assert.equal(inline.kind, "inline");
    const parsed = parseSourceMap(inline.data);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.sources[0].content, "console.log('original');");

    const remote = resolveSourceMapReference("../maps/app.js.map", "https://example.com/js/app.js");
    assert.equal(remote.kind, "remote");
    assert.equal(remote.url, "https://example.com/maps/app.js.map");
  });
});
