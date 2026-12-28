"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { CaptureManager } = require("../../src/services/capture-manager");

describe("CaptureManager", () => {
  it("redacts sensitive headers by default and tracks redirects", () => {
    const cm = new CaptureManager();
    cm.recordRequest({
      requestId: "r1",
      type: "Document",
      request: {
        url: "https://example.com/start",
        method: "GET",
        headers: { Authorization: "Bearer secret", Cookie: "sid=1", Accept: "text/html" }
      }
    });
    cm.recordRequest({
      requestId: "r1",
      type: "Document",
      request: {
        url: "https://example.com/final",
        method: "GET",
        headers: { Accept: "text/html" }
      },
      redirectResponse: { status: 302, statusText: "Found", mimeType: "text/html" }
    });

    const detail = cm.getRequestDetail("r1");
    assert.equal(detail.redirects.length, 1);
    assert.equal(detail.redirects[0].status, 302);
    assert.equal(detail.requestHeaders.Accept, "text/html");
    assert.equal(detail.requestHeaders.Authorization, undefined);
  });

  it("evicts oldest response bodies when exceeding memory budget", () => {
    const cm = new CaptureManager({ maxResourceBytes: 100, maxTotalBytes: 120 });
    for (const id of ["a", "b"]) {
      cm.recordRequest({ requestId: id, request: { url: `https://example.com/${id}.js`, method: "GET" } });
      cm.recordResponse({ requestId: id, type: "Script", response: { url: `https://example.com/${id}.js`, status: 200, mimeType: "application/javascript" } });
      cm.recordBody(id, { body: "x".repeat(80), base64Encoded: false });
    }

    assert.equal(cm.getResourceBody("a").captureState, "evicted");
    assert.equal(cm.getResourceBody("a").body, null);
    assert.equal(cm.getResourceBody("b").captureState, "captured");
    assert.equal(cm.getStats().totalBodyBytes, 80);
  });

  it("captures original main-frame HTML separately from live DOM", () => {
    const cm = new CaptureManager();
    cm.recordResponse({
      requestId: "doc1",
      type: "Document",
      response: { url: "https://example.com/", status: 200, mimeType: "text/html; charset=utf-8" }
    });
    cm.recordBody("doc1", {
      body: "<!doctype html><html><body>Server</body></html>",
      base64Encoded: false,
      isMainDocument: true
    });

    assert.equal(cm.originalHtml, "<!doctype html><html><body>Server</body></html>");
    assert.equal(cm.originalHtmlStatus, 200);
  });

  it("enforces maxRequests retention cap", () => {
    const cm = new CaptureManager({ maxRequests: 3 });
    for (let i = 1; i <= 5; i += 1) {
      cm.recordRequest({ requestId: `r${i}`, request: { url: `https://example.com/${i}`, method: "GET" } });
    }
    const list = cm.listRequests();
    assert.equal(list.length, 3);
    assert.deepEqual(list.map(r => r.requestId), ["r3", "r4", "r5"]);
  });

  it("respects pause and preserveLog flags", () => {
    const cm = new CaptureManager();
    cm.setPaused(true);
    cm.recordRequest({ requestId: "p1", request: { url: "https://example.com/skip", method: "GET" } });
    assert.equal(cm.listRequests().length, 0);

    cm.setPaused(false);
    cm.recordRequest({ requestId: "k1", request: { url: "https://example.com/keep", method: "GET" } });
    cm.setPreserveLog(true);
    cm.clear({ force: false });
    assert.equal(cm.listRequests().length, 1);
    cm.clear({ force: true });
    assert.equal(cm.listRequests().length, 0);
  });
});
