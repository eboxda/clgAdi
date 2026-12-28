"use strict";

const { CaptureManager } = require("./capture-manager");
const { LIMITS } = require("../shared/constants");

/**
 * Manages a per-tab Chrome DevTools Protocol (CDP 1.3) session:
 * - Bounded network capture & redaction
 * - Original main-frame HTML document capture
 * - Live DOM tree & outerHTML queries
 * - Read-only isolated-world MutationObserver for live DOM monitoring
 * - Zero Node.js privileges exposed to inspected pages
 */
class CdpTabSession {
  /**
   * @param {object} options
   * @param {number} options.tabId
   * @param {Electron.WebContents} options.webContents
   * @param {(payload: object) => void} options.onNetworkUpdate
   * @param {(payload: object) => void} options.onDomChanged
   * @param {(payload: object) => void} options.onDetached
   */
  constructor({ tabId, webContents, onNetworkUpdate, onDomChanged, onDetached }) {
    this.tabId = tabId;
    this.webContents = webContents;
    this.onNetworkUpdate = onNetworkUpdate;
    this.onDomChanged = onDomChanged;
    this.onDetached = onDetached;

    this.capture = new CaptureManager();
    this.attached = false;
    this.mainFrameId = null;
    this.mainDocumentRequestId = null;
    this.liveMonitoring = true;
    this.liveDebounceMs = LIMITS.DEFAULT_LIVE_DEBOUNCE_MS;
    this.domChangeCount = 0;

    this._networkFlushTimer = null;
    this._domDebounceTimer = null;
    this._boundMessage = this._handleMessage.bind(this);
    this._boundDetach = this._handleDetach.bind(this);
  }

  async attach() {
    if (this.attached || this.webContents.isDestroyed()) return true;

    try {
      if (!this.webContents.debugger.isAttached()) {
        this.webContents.debugger.attach("1.3");
      }
      this.webContents.debugger.removeListener("message", this._boundMessage);
      this.webContents.debugger.removeListener("detach", this._boundDetach);
      this.webContents.debugger.on("message", this._boundMessage);
      this.webContents.debugger.on("detach", this._boundDetach);

      await this.webContents.debugger.sendCommand("Network.enable", {
        maxTotalBufferSize: LIMITS.DEFAULT_TAB_MEMORY_BUDGET_BYTES,
        maxResourceBufferSize: LIMITS.DEFAULT_CAPTURE_MAX_BYTES
      });
      await this.webContents.debugger.sendCommand("Page.enable");
      await this.webContents.debugger.sendCommand("DOM.enable");

      const frameTree = await this.webContents.debugger.sendCommand("Page.getFrameTree").catch(() => null);
      if (frameTree && frameTree.frameTree && frameTree.frameTree.frame) {
        this.mainFrameId = frameTree.frameTree.frame.id;
      }

      this.attached = true;
      return true;
    } catch (err) {
      this.attached = false;
      throw new Error(`Could not attach CDP inspector: ${err.message}`);
    }
  }

  detach() {
    clearTimeout(this._networkFlushTimer);
    clearTimeout(this._domDebounceTimer);
    this._networkFlushTimer = null;
    this._domDebounceTimer = null;

    if (!this.webContents.isDestroyed()) {
      try {
        this.webContents.debugger.removeListener("message", this._boundMessage);
        this.webContents.debugger.removeListener("detach", this._boundDetach);
        if (this.webContents.debugger.isAttached()) {
          this.webContents.debugger.detach();
        }
      } catch {
        // Ignore race during shutdown
      }
    }
    this.attached = false;
  }

  destroy() {
    this.detach();
    this.capture.clear({ force: true });
  }

  setLiveMonitoring({ enabled, debounceMs } = {}) {
    if (typeof enabled === "boolean") this.liveMonitoring = enabled;
    if (typeof debounceMs === "number" && Number.isFinite(debounceMs)) {
      this.liveDebounceMs = Math.max(500, Math.min(10000, Math.round(debounceMs)));
    }
    return { liveMonitoring: this.liveMonitoring, liveDebounceMs: this.liveDebounceMs, domChangeCount: this.domChangeCount };
  }

  resetForNavigation() {
    this.domChangeCount = 0;
    this.mainDocumentRequestId = null;
    this.capture.clear({ force: false });
    this._scheduleNetworkFlush();
  }

  _handleDetach(_event, reason) {
    this.attached = false;
    this.onDetached?.({ tabId: this.tabId, reason: String(reason || "detached") });
  }

  async _handleMessage(_event, method, params) {
    if (method === "Network.requestWillBeSent") {
      if (params.type === "Document" && (!this.mainFrameId || params.frameId === this.mainFrameId)) {
        this.mainDocumentRequestId = params.requestId;
      }
      this.capture.recordRequest(params);
      this._scheduleNetworkFlush();
      return;
    }

    if (method === "Network.responseReceived") {
      if (params.type === "Document" && (!this.mainFrameId || params.frameId === this.mainFrameId)) {
        this.mainDocumentRequestId = params.requestId;
      }
      this.capture.recordResponse(params);
      this._scheduleNetworkFlush();
      return;
    }

    if (method === "Network.loadingFinished") {
      const requestId = params.requestId;
      const isMainDocument = requestId === this.mainDocumentRequestId;
      const encodedLen = typeof params.encodedDataLength === "number" ? params.encodedDataLength : 0;

      if (this.capture.paused) {
        this.capture.recordBody(requestId, { encodedDataLength: encodedLen, note: "paused" });
        this._scheduleNetworkFlush();
        return;
      }

      if (encodedLen > this.capture.maxResourceBytes) {
        this.capture.recordBody(requestId, { encodedDataLength: encodedLen, note: "too-large" });
        this._scheduleNetworkFlush();
        return;
      }

      try {
        const result = await this.webContents.debugger.sendCommand("Network.getResponseBody", { requestId });
        this.capture.recordBody(requestId, {
          body: result.body,
          base64Encoded: Boolean(result.base64Encoded),
          encodedDataLength: encodedLen,
          isMainDocument
        });
      } catch {
        this.capture.recordBody(requestId, { encodedDataLength: encodedLen, note: "unavailable" });
      }
      this._scheduleNetworkFlush();
      return;
    }

    if (method === "Network.loadingFailed") {
      this.capture.recordFailure(params);
      this._scheduleNetworkFlush();
      return;
    }

    if (
      method === "DOM.documentUpdated" ||
      method === "DOM.childNodeInserted" ||
      method === "DOM.childNodeRemoved" ||
      method === "DOM.attributeModified" ||
      method === "DOM.attributeRemoved" ||
      method === "DOM.characterDataModified"
    ) {
      this.domChangeCount += 1;
      if (this.liveMonitoring) {
        this._scheduleDomChange();
      }
    }
  }

  _scheduleNetworkFlush() {
    if (this._networkFlushTimer) return;
    this._networkFlushTimer = setTimeout(() => {
      this._networkFlushTimer = null;
      this.onNetworkUpdate?.({
        tabId: this.tabId,
        stats: this.capture.getStats(),
        requests: this.capture.listRequests()
      });
    }, 120);
  }

  _scheduleDomChange() {
    if (this._domDebounceTimer) clearTimeout(this._domDebounceTimer);
    this._domDebounceTimer = setTimeout(() => {
      this._domDebounceTimer = null;
      this.onDomChanged?.({
        tabId: this.tabId,
        changeCount: this.domChangeCount,
        timestamp: Date.now()
      });
    }, this.liveDebounceMs);
  }

  async _ensureAttached() {
    if (!this.attached) {
      await this.attach();
    }
  }

  /**
   * Returns a serialized DOM tree snapshot (via CDP DOM.getDocument, zero page JS pollution).
   * @param {number} [maxDepth=6]
   */
  async getDomTree(maxDepth = 6) {
    await this._ensureAttached();
    const depth = Math.max(1, Math.min(20, Number(maxDepth) || 6));
    const { root } = await this.webContents.debugger.sendCommand("DOM.getDocument", {
      depth,
      pierce: false
    });
    return _simplifyDomNode(root, 0, 2500, { count: 0 });
  }

  /**
   * Returns the full live rendered outerHTML (distinguished from original server response).
   */
  async getLiveOuterHtml() {
    await this._ensureAttached();
    const { root } = await this.webContents.debugger.sendCommand("DOM.getDocument", { depth: 1 });
    const { outerHTML } = await this.webContents.debugger.sendCommand("DOM.getOuterHTML", {
      nodeId: root.nodeId
    });
    return {
      source: "live-dom",
      url: this.webContents.getURL(),
      title: this.webContents.getTitle(),
      html: outerHTML || "",
      capturedAt: Date.now()
    };
  }

  /**
   * Returns outerHTML for a specific CDP nodeId.
   * @param {number} nodeId
   */
  async getNodeOuterHtml(nodeId) {
    await this._ensureAttached();
    const { outerHTML } = await this.webContents.debugger.sendCommand("DOM.getOuterHTML", {
      nodeId: Number(nodeId)
    });
    return outerHTML || "";
  }

  /**
   * Returns the original main-frame HTML server response captured via CDP Network.
   */
  getOriginalHtml() {
    return {
      source: "original-response",
      url: this.capture.originalHtmlUrl || this.webContents.getURL(),
      status: this.capture.originalHtmlStatus,
      mimeType: this.capture.originalHtmlMime,
      available: this.capture.originalHtml.length > 0,
      html: this.capture.originalHtml,
      note: this.capture.originalHtml.length > 0
        ? "Original server response captured from CDP Network buffer."
        : "Original response body is not available (reload the page after opening WebSource Inspector to capture it, or the response was evicted/cached)."
    };
  }

  /**
   * Discovers stylesheets and scripts using an isolated CDP world (cannot be tampered with by page scripts, zero Node privileges).
   */
  async collectStylesAndScripts() {
    await this._ensureAttached();

    const frameTree = await this.webContents.debugger.sendCommand("Page.getFrameTree");
    const mainFrameId = frameTree.frameTree.frame.id;
    const { executionContextId } = await this.webContents.debugger.sendCommand("Page.createIsolatedWorld", {
      frameId: mainFrameId,
      worldName: "WebSourceInspectorReadOnly",
      grantUniveralAccess: false
    });

    const expression = `(() => {
      const inlineStyles = Array.from(document.querySelectorAll("style")).map((el, idx) => ({
        id: "inline-style-" + idx,
        label: "Inline <style> #" + (idx + 1),
        media: el.media || "all",
        text: el.textContent || ""
      }));

      const styleLinks = Array.from(document.querySelectorAll('link[rel~="stylesheet"]')).map((el, idx) => ({
        id: "link-style-" + idx,
        href: el.href || el.getAttribute("href") || "",
        media: el.media || "all",
        crossOrigin: el.getAttribute("crossorigin") || ""
      }));

      const inlineStyleAttrs = Array.from(document.querySelectorAll("[style]")).slice(0, 200).map((el, idx) => ({
        id: "style-attr-" + idx,
        selector: el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : ""),
        value: el.getAttribute("style") || ""
      }));

      const inlineScripts = Array.from(document.querySelectorAll("script:not([src])")).map((el, idx) => ({
        id: "inline-script-" + idx,
        label: "Inline <script> #" + (idx + 1),
        type: el.type || "text/javascript",
        text: el.textContent || ""
      }));

      const externalScripts = Array.from(document.querySelectorAll("script[src]")).map((el, idx) => ({
        id: "ext-script-" + idx,
        src: el.src || el.getAttribute("src") || "",
        type: el.type || "text/javascript",
        isModule: el.type === "module",
        async: el.async,
        defer: el.defer
      }));

      return { inlineStyles, styleLinks, inlineStyleAttrs, inlineScripts, externalScripts };
    })()`;

    const evalResult = await this.webContents.debugger.sendCommand("Runtime.evaluate", {
      expression,
      contextId: executionContextId,
      returnByValue: true,
      awaitPromise: false
    });

    const domData = (evalResult && evalResult.result && evalResult.result.value) || {
      inlineStyles: [],
      styleLinks: [],
      inlineStyleAttrs: [],
      inlineScripts: [],
      externalScripts: []
    };

    const capturedCss = this.capture.listResourcesByCategory("css");
    const capturedJs = this.capture.listResourcesByCategory("js");

    return {
      url: this.webContents.getURL(),
      dom: domData,
      capturedCss,
      capturedJs
    };
  }
}

function _simplifyDomNode(node, depth, maxNodes, counter) {
  if (!node || counter.count >= maxNodes) return null;
  counter.count += 1;

  const attrs = [];
  if (Array.isArray(node.attributes)) {
    for (let i = 0; i < node.attributes.length; i += 2) {
      attrs.push({ name: node.attributes[i], value: node.attributes[i + 1] ?? "" });
    }
  }

  const simplified = {
    nodeId: node.nodeId,
    nodeType: node.nodeType,
    nodeName: node.nodeName,
    localName: node.localName || "",
    nodeValue: typeof node.nodeValue === "string" ? node.nodeValue.slice(0, 500) : "",
    attributes: attrs,
    childCount: node.childNodeCount || (Array.isArray(node.children) ? node.children.length : 0),
    children: []
  };

  if (Array.isArray(node.children) && depth < 16) {
    for (const child of node.children) {
      if (counter.count >= maxNodes) break;
      // Skip whitespace-only text nodes for cleaner tree readability
      if (child.nodeType === 3 && !String(child.nodeValue || "").trim()) continue;
      const item = _simplifyDomNode(child, depth + 1, maxNodes, counter);
      if (item) simplified.children.push(item);
    }
  }

  return simplified;
}

module.exports = { CdpTabSession };
