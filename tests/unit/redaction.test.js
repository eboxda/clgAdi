"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { isSensitiveHeader, redactHeaders, redactUrlQuery } = require("../../src/shared/redaction");

describe("Privacy redaction", () => {
  it("flags common credential headers as sensitive", () => {
    assert.equal(isSensitiveHeader("Authorization"), true);
    assert.equal(isSensitiveHeader("Cookie"), true);
    assert.equal(isSensitiveHeader("Set-Cookie"), true);
    assert.equal(isSensitiveHeader("X-API-Key"), true);
    assert.equal(isSensitiveHeader("X-Custom-Secret"), true);
    assert.equal(isSensitiveHeader("Content-Type"), false);
  });

  it("redacts sensitive header values by default", () => {
    const out = redactHeaders({
      Authorization: "Bearer super-secret",
      Cookie: "sid=abc123",
      "Content-Type": "application/json"
    });
    assert.deepEqual(out, {
      Authorization: "[REDACTED]",
      Cookie: "[REDACTED]",
      "Content-Type": "application/json"
    });
  });

  it("preserves headers only when redact=false is explicitly requested", () => {
    const out = redactHeaders({ Authorization: "Bearer abc" }, { redact: false });
    assert.equal(out.Authorization, "Bearer abc");
  });

  it("redacts sensitive URL query parameters while preserving benign ones", () => {
    const out = redactUrlQuery("https://api.example.com/data?page=2&access_token=xyz&api_key=123");
    assert.equal(out, "https://api.example.com/data?page=2&access_token=%5BREDACTED%5D&api_key=%5BREDACTED%5D");
  });
});
