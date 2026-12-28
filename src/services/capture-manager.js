"use strict";

const { LIMITS } = require("../shared/constants");
const { classifyResource, isTextMime, normalizeMimeType } = require("../shared/mime");
const { redactHeaders, redactUrlQuery } = require("../shared/redaction");

/**
 * Stores per-tab network requests and captured response bodies within strict memory bounds.
 * Redacts sensitive headers and omits request bodies by default.
 */
class CaptureManager {
  /**
   * @param {object} [options]
   * @param {number} [options.maxResourceBytes]
   * @param {number} [options.maxTotalBytes]
   * @param {number} [options.maxRequests]
   * @param {boolean} [options.redactSensitive]
   */
  constructor({
    maxResourceBytes = LIMITS.DEFAULT_CAPTURE_MAX_BYTES,
    maxTotalBytes = LIMITS.DEFAULT_TAB_MEMORY_BUDGET_BYTES,
    maxRequests = LIMITS.DEFAULT_NETWORK_RETENTION,
    redactSensitive = true
  } = {}) {
    this.maxResourceBytes = maxResourceBytes;
    this.maxTotalBytes = maxTotalBytes;
    this.maxRequests = maxRequests;
    this.redactSensitive = redactSensitive;
    this.paused = false;
    this.preserveLog = false;

    /** @type {Map<string, object>} requestId -> network entry */
    this.requests = new Map();
    /** @type {Map<string, object>} requestId -> resource metadata & optional body */
    this.resources = new Map();
    /** @type {Map<string, number>} requestId -> byte size currently retained */
    this.bodySizes = new Map();
    this.totalBodyBytes = 0;

    /** @type {string} Original main-frame HTML document response */
    this.originalHtml = "";
    this.originalHtmlUrl = "";
    this.originalHtmlStatus = null;
    this.originalHtmlMime = "";
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
  }

  setPreserveLog(preserve) {
    this.preserveLog = Boolean(preserve);
  }

  clear({ force = true } = {}) {
    if (!force && this.preserveLog) return;
    this.requests.clear();
    this.resources.clear();
    this.bodySizes.clear();
    this.totalBodyBytes = 0;
    this.originalHtml = "";
    this.originalHtmlUrl = "";
    this.originalHtmlStatus = null;
    this.originalHtmlMime = "";
  }

  /**
   * Records Network.requestWillBeSent event safely.
   * @param {object} params
   */
  recordRequest(params) {
    if (this.paused || !params || !params.requestId) return null;
    const req = params.request || {};
    const requestId = String(params.requestId);
    const existing = this.requests.get(requestId);

    // Handle redirect chain if redirectResponse is present
    const redirects = existing && Array.isArray(existing.redirects) ? [...existing.redirects] : [];
    if (params.redirectResponse && existing) {
      redirects.push({
        url: existing.url,
        status: params.redirectResponse.status || 0,
        statusText: params.redirectResponse.statusText || "",
        mimeType: normalizeMimeType(params.redirectResponse.mimeType)
      });
    }

    const entry = {
      requestId,
      url: String(req.url || existing?.url || ""),
      safeUrl: redactUrlQuery(req.url || existing?.url || ""),
      method: String(req.method || "GET"),
      resourceType: String(params.type || existing?.resourceType || "Other"),
      status: existing?.status ?? "Pending",
      statusText: existing?.statusText ?? "",
      mimeType: existing?.mimeType ?? "",
      size: existing?.size ?? 0,
      encodedDataLength: existing?.encodedDataLength ?? 0,
      durationMs: existing?.durationMs ?? null,
      startedAt: existing?.startedAt ?? Date.now(),
      initiator: _summarizeInitiator(params.initiator || existing?.initiator),
      fromCache: false,
      fromServiceWorker: false,
      failed: false,
      errorText: "",
      requestHeaders: redactHeaders(req.headers, { redact: this.redactSensitive }),
      responseHeaders: existing?.responseHeaders ?? {},
      redirects,
      captureState: existing?.captureState ?? "pending",
      category: classifyResource({
        mimeType: existing?.mimeType || "",
        resourceType: params.type || existing?.resourceType || "",
        url: req.url || ""
      })
    };

    this.requests.set(requestId, entry);
    this._enforceRequestLimit();
    return entry;
  }

  /**
   * Records Network.responseReceived event safely.
   * @param {object} params
   */
  recordResponse(params) {
    if (this.paused || !params || !params.requestId) return null;
    const response = params.response || {};
    const requestId = String(params.requestId);
    const mimeType = normalizeMimeType(response.mimeType);
    const resourceType = String(params.type || "Other");
    const url = String(response.url || "");
    const category = classifyResource({ mimeType, resourceType, url });
    const responseHeaders = redactHeaders(response.headers, { redact: this.redactSensitive });

    const reqEntry = this.requests.get(requestId) || {
      requestId,
      url,
      safeUrl: redactUrlQuery(url),
      method: "GET",
      startedAt: Date.now(),
      initiator: "other",
      requestHeaders: {},
      redirects: []
    };

    reqEntry.url = url || reqEntry.url;
    reqEntry.safeUrl = redactUrlQuery(reqEntry.url);
    reqEntry.status = typeof response.status === "number" ? response.status : reqEntry.status;
    reqEntry.statusText = String(response.statusText || "");
    reqEntry.mimeType = mimeType;
    reqEntry.resourceType = resourceType;
    reqEntry.category = category;
    reqEntry.fromCache = Boolean(response.fromDiskCache || response.fromPrefetchCache);
    reqEntry.fromServiceWorker = Boolean(response.fromServiceWorker);
    reqEntry.responseHeaders = responseHeaders;
    reqEntry.captureState = "waiting-body";
    this.requests.set(requestId, reqEntry);

    const sourceMapHeader = _findHeaderCaseInsensitive(response.headers, "sourcemap")
      || _findHeaderCaseInsensitive(response.headers, "x-sourcemap")
      || "";

    this.resources.set(requestId, {
      requestId,
      url: reqEntry.url,
      safeUrl: reqEntry.safeUrl,
      mimeType,
      resourceType,
      category,
      status: reqEntry.status,
      statusText: reqEntry.statusText,
      isText: isTextMime(mimeType) || category === "html" || category === "css" || category === "js",
      fromCache: reqEntry.fromCache,
      fromServiceWorker: reqEntry.fromServiceWorker,
      sourceMapHeader,
      size: 0,
      encodedDataLength: 0,
      body: null,
      base64Encoded: false,
      captureState: "waiting-body",
      captureNote: "",
      capturedAt: Date.now()
    });

    this._enforceRequestLimit();
    return reqEntry;
  }

  /**
   * Stores a captured response body if within per-resource and per-tab budgets.
   * Evicts oldest retained bodies first when over budget while keeping metadata intact.
   * @param {string} requestId
   * @param {{ body?: string, base64Encoded?: boolean, encodedDataLength?: number, isMainDocument?: boolean, note?: string }} info
   */
  recordBody(requestId, info = {}) {
    const id = String(requestId);
    const reqEntry = this.requests.get(id);
    const resEntry = this.resources.get(id);
    if (!resEntry) return null;

    if (typeof info.encodedDataLength === "number" && info.encodedDataLength >= 0) {
      resEntry.encodedDataLength = info.encodedDataLength;
      if (reqEntry) {
        reqEntry.encodedDataLength = info.encodedDataLength;
        reqEntry.durationMs = Math.max(0, Date.now() - (reqEntry.startedAt || Date.now()));
      }
    }

    if (typeof info.body !== "string") {
      resEntry.captureState = info.note ? info.note : "unavailable";
      resEntry.captureNote = _humanCaptureNote(resEntry.captureState);
      if (reqEntry) reqEntry.captureState = resEntry.captureState;
      return resEntry;
    }

    const byteLength = info.base64Encoded
      ? Math.floor((info.body.length * 3) / 4)
      : Buffer.byteLength(info.body, "utf8");

    if (byteLength > this.maxResourceBytes) {
      resEntry.size = byteLength;
      resEntry.captureState = "too-large";
      resEntry.captureNote = `Exceeded per-resource capture limit (${Math.round(this.maxResourceBytes / 1024 / 1024)} MB).`;
      if (reqEntry) {
        reqEntry.size = byteLength;
        reqEntry.captureState = "too-large";
      }
      return resEntry;
    }

    // Remove previous size if replacing
    if (this.bodySizes.has(id)) {
      this.totalBodyBytes -= this.bodySizes.get(id);
      this.bodySizes.delete(id);
    }

    // Evict oldest bodies until new body fits inside budget
    this._evictBodiesFor(byteLength);

    resEntry.body = info.body;
    resEntry.base64Encoded = Boolean(info.base64Encoded);
    resEntry.size = byteLength;
    resEntry.capturedAt = Date.now();
    resEntry.captureState = "captured";
    resEntry.captureNote = "";
    this.bodySizes.set(id, byteLength);
    this.totalBodyBytes += byteLength;

    if (reqEntry) {
      reqEntry.size = byteLength;
      reqEntry.captureState = "captured";
    }

    if (info.isMainDocument && resEntry.category === "html") {
      this.originalHtml = info.base64Encoded
        ? Buffer.from(info.body, "base64").toString("utf8")
        : info.body;
      this.originalHtmlUrl = resEntry.url;
      this.originalHtmlStatus = resEntry.status;
      this.originalHtmlMime = resEntry.mimeType;
    }

    return resEntry;
  }

  /**
   * Records Network.loadingFailed event.
   * @param {object} params
   */
  recordFailure(params) {
    if (this.paused || !params || !params.requestId) return null;
    const id = String(params.requestId);
    const reqEntry = this.requests.get(id);
    if (reqEntry) {
      reqEntry.failed = true;
      reqEntry.status = params.canceled ? "Canceled" : "Failed";
      reqEntry.errorText = String(params.errorText || params.blockedReason || "Request failed");
      reqEntry.durationMs = Math.max(0, Date.now() - (reqEntry.startedAt || Date.now()));
      reqEntry.captureState = "failed";
    }
    const resEntry = this.resources.get(id);
    if (resEntry) {
      resEntry.captureState = "failed";
      resEntry.captureNote = String(params.errorText || params.blockedReason || "Request failed");
    }
    return reqEntry || null;
  }

  /**
   * Returns a bounded summary list of network requests (without heavy bodies).
   * @param {{ search?: string, category?: string, statusFilter?: string }} [filter]
   */
  listRequests({ search = "", category = "all", statusFilter = "all" } = {}) {
    const query = String(search || "").trim().toLowerCase();
    const out = [];

    for (const req of this.requests.values()) {
      if (category && category !== "all" && req.category !== category) continue;
      if (statusFilter === "errors" && !(req.failed || (typeof req.status === "number" && req.status >= 400))) continue;
      if (statusFilter === "ok" && !(typeof req.status === "number" && req.status >= 200 && req.status < 400)) continue;
      if (statusFilter === "cached" && !req.fromCache && !req.fromServiceWorker) continue;
      if (query) {
        const hay = `${req.url} ${req.method} ${req.mimeType} ${req.resourceType} ${req.status}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }
      out.push({
        requestId: req.requestId,
        url: req.url,
        safeUrl: req.safeUrl,
        method: req.method,
        resourceType: req.resourceType,
        category: req.category,
        status: req.status,
        statusText: req.statusText,
        mimeType: req.mimeType,
        size: req.size,
        encodedDataLength: req.encodedDataLength,
        durationMs: req.durationMs,
        initiator: req.initiator,
        fromCache: req.fromCache,
        fromServiceWorker: req.fromServiceWorker,
        failed: req.failed,
        errorText: req.errorText,
        captureState: req.captureState,
        redirectCount: Array.isArray(req.redirects) ? req.redirects.length : 0
      });
    }

    return out;
  }

  getRequestDetail(requestId) {
    const req = this.requests.get(String(requestId));
    if (!req) return null;
    const res = this.resources.get(String(requestId));
    return {
      ...req,
      hasBody: Boolean(res && res.body !== null),
      captureNote: res ? res.captureNote : "",
      isText: res ? res.isText : false
    };
  }

  getResourceBody(requestId) {
    const res = this.resources.get(String(requestId));
    if (!res) return null;
    return {
      requestId: res.requestId,
      url: res.url,
      mimeType: res.mimeType,
      category: res.category,
      status: res.status,
      isText: res.isText,
      size: res.size,
      base64Encoded: res.base64Encoded,
      body: res.body,
      captureState: res.captureState,
      captureNote: res.captureNote,
      sourceMapHeader: res.sourceMapHeader
    };
  }

  listResourcesByCategory(category) {
    const out = [];
    for (const res of this.resources.values()) {
      if (category && category !== "all" && res.category !== category) continue;
      out.push({
        requestId: res.requestId,
        url: res.url,
        safeUrl: res.safeUrl,
        mimeType: res.mimeType,
        resourceType: res.resourceType,
        category: res.category,
        status: res.status,
        size: res.size,
        isText: res.isText,
        fromCache: res.fromCache,
        fromServiceWorker: res.fromServiceWorker,
        captured: res.body !== null,
        captureState: res.captureState,
        captureNote: res.captureNote,
        sourceMapHeader: res.sourceMapHeader
      });
    }
    return out;
  }

  getStats() {
    return {
      requestCount: this.requests.size,
      resourceCount: this.resources.size,
      capturedBodies: this.bodySizes.size,
      totalBodyBytes: this.totalBodyBytes,
      maxTotalBytes: this.maxTotalBytes,
      paused: this.paused,
      preserveLog: this.preserveLog
    };
  }

  _evictBodiesFor(incomingBytes) {
    if (this.totalBodyBytes + incomingBytes <= this.maxTotalBytes) return;
    for (const [oldId, oldSize] of this.bodySizes.entries()) {
      if (this.totalBodyBytes + incomingBytes <= this.maxTotalBytes) break;
      const res = this.resources.get(oldId);
      if (res) {
        res.body = null;
        res.base64Encoded = false;
        res.captureState = "evicted";
        res.captureNote = "Evicted from in-memory buffer to respect tab memory limit.";
      }
      const req = this.requests.get(oldId);
      if (req && req.captureState === "captured") {
        req.captureState = "evicted";
      }
      this.bodySizes.delete(oldId);
      this.totalBodyBytes -= oldSize;
    }
  }

  _enforceRequestLimit() {
    while (this.requests.size > this.maxRequests) {
      const oldestKey = this.requests.keys().next().value;
      this.requests.delete(oldestKey);
      if (this.bodySizes.has(oldestKey)) {
        this.totalBodyBytes -= this.bodySizes.get(oldestKey);
        this.bodySizes.delete(oldestKey);
      }
      this.resources.delete(oldestKey);
    }
  }
}

function _summarizeInitiator(raw) {
  if (!raw || typeof raw !== "object") return "other";
  if (typeof raw === "string") return raw;
  const type = String(raw.type || "other");
  if (raw.url) return `${type}: ${raw.url}`;
  if (raw.stack && Array.isArray(raw.stack.callFrames) && raw.stack.callFrames[0]) {
    const frame = raw.stack.callFrames[0];
    return `${type}: ${frame.url || frame.functionName || "script"}`;
  }
  return type;
}

function _findHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? String(v[0] || "") : String(v || "");
    }
  }
  return "";
}

function _humanCaptureNote(state) {
  switch (state) {
    case "too-large": return "Response exceeded per-resource capture size limit.";
    case "evicted": return "Body evicted to stay within tab memory budget.";
    case "paused": return "Capture paused when response finished.";
    case "failed": return "Network request failed or was canceled.";
    default: return "Response body not available from Chromium buffer (cache, CORS opaque, stream, or empty response).";
  }
}

module.exports = { CaptureManager };
