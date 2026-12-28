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
  constructor({ tabId, webContents, onNetworkUpdate, onDomChanged, onDetached, onNodePicked }) {
    this.tabId = tabId;
    this.webContents = webContents;
    this.onNetworkUpdate = onNetworkUpdate;
    this.onDomChanged = onDomChanged;
    this.onDetached = onDetached;
    this.onNodePicked = onNodePicked;

    this.capture = new CaptureManager();
    this.attached = false;
    this.pickMode = false;
    this.mainFrameId = null;
    this.mainDocumentRequestId = null;
    this.liveMonitoring = true;
    this.liveDebounceMs = LIMITS.DEFAULT_LIVE_DEBOUNCE_MS;
    this.domChangeCount = 0;
    /** @type {Map<string, { sourceURL: string, isInline: boolean, title: string }>} */
    this.styleSheets = new Map();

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
      await this.webContents.debugger.sendCommand("CSS.enable").catch(() => {});
      await this.webContents.debugger.sendCommand("Overlay.enable").catch(() => {});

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
    this.pickMode = false;
    this.styleSheets.clear();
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

    if (method === "CSS.styleSheetAdded" && params && params.header) {
      this.styleSheets.set(params.header.styleSheetId, {
        sourceURL: params.header.sourceURL || "",
        isInline: Boolean(params.header.isInline),
        title: params.header.title || ""
      });
      return;
    }

    if (method === "Overlay.inspectNodeRequested") {
      this.pickMode = false;
      try {
        await this.webContents.debugger.sendCommand("Overlay.setInspectMode", {
          mode: "none",
          highlightConfig: {}
        });
        await this.webContents.debugger.sendCommand("DOM.getDocument", { depth: 1 });
        const { nodeIds } = await this.webContents.debugger.sendCommand("DOM.pushNodesByBackendIdsToFrontend", {
          backendNodeIds: [params.backendNodeId]
        });
        const nodeId = nodeIds && nodeIds[0];
        if (nodeId) {
          const details = await this.getNodeDetails(nodeId);
          await this.highlightNode(nodeId).catch(() => {});
          this.onNodePicked?.({ tabId: this.tabId, details });
        }
      } catch {
        this.onNodePicked?.({ tabId: this.tabId, details: null, error: "Could not resolve the clicked element." });
      }
      return;
    }

    if (method === "Overlay.inspectModeCanceled") {
      this.pickMode = false;
      this.onNodePicked?.({ tabId: this.tabId, canceled: true });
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
   * Enables or disables Chromium's native element picker overlay.
   * When user clicks an element on the page, Overlay.inspectNodeRequested fires without triggering links.
   * @param {boolean} enabled
   */
  async setPickMode(enabled) {
    await this._ensureAttached();
    await this.webContents.debugger.sendCommand("Overlay.enable").catch(() => {});
    const next = Boolean(enabled);
    this.pickMode = next;
    await this.webContents.debugger.sendCommand("Overlay.setInspectMode", {
      mode: next ? "searchForNode" : "none",
      highlightConfig: next ? _highlightConfig() : {}
    });
    return { pickMode: this.pickMode };
  }

  async highlightNode(nodeId) {
    await this._ensureAttached();
    await this.webContents.debugger.sendCommand("Overlay.highlightNode", {
      nodeId: Number(nodeId),
      highlightConfig: _highlightConfig()
    });
    return true;
  }

  async clearHighlight() {
    await this._ensureAttached();
    await this.webContents.debugger.sendCommand("Overlay.hideHighlight").catch(() => {});
    return true;
  }

  /**
   * Collects full element details (outerHTML, attributes, selector, box model, computed & matched CSS, related URLs).
   * @param {number} nodeId
   */
  async getNodeDetails(nodeId) {
    await this._ensureAttached();
    const id = Number(nodeId);
    const [{ node }, { outerHTML }, computedRes, matchedRes, boxRes] = await Promise.all([
      this.webContents.debugger.sendCommand("DOM.describeNode", { nodeId: id, depth: 1 }),
      this.webContents.debugger.sendCommand("DOM.getOuterHTML", { nodeId: id }),
      this.webContents.debugger.sendCommand("CSS.getComputedStyleForNode", { nodeId: id }).catch(() => ({ computedStyle: [] })),
      this.webContents.debugger.sendCommand("CSS.getMatchedStylesForNode", { nodeId: id }).catch(() => ({})),
      this.webContents.debugger.sendCommand("DOM.getBoxModel", { nodeId: id }).catch(() => null)
    ]);

    const attributes = [];
    if (node && Array.isArray(node.attributes)) {
      for (let i = 0; i < node.attributes.length; i += 2) {
        attributes.push({ name: node.attributes[i], value: node.attributes[i + 1] ?? "" });
      }
    }

    const tagName = (node && (node.localName || node.nodeName || "")).toLowerCase();
    const idAttr = attributes.find(a => a.name === "id")?.value || "";
    const classAttr = attributes.find(a => a.name === "class")?.value || "";
    const selector = `${tagName || "node"}${idAttr ? `#${idAttr}` : ""}${
      classAttr
        ? "." + classAttr.trim().split(/\s+/).filter(Boolean).slice(0, 4).join(".")
        : ""
    }`;

    const inlineStyle = attributes.find(a => a.name === "style")?.value || "";

    const matchedRules = [];
    if (matchedRes && Array.isArray(matchedRes.matchedCSSRules)) {
      for (const entry of matchedRes.matchedCSSRules.slice(0, 40)) {
        const rule = entry.rule || {};
        const origin = rule.origin || "regular";
        if (origin === "user-agent") continue;
        const selectorText = rule.selectorList ? rule.selectorList.text : "";
        const styleText = rule.style && typeof rule.style.cssText === "string"
          ? rule.style.cssText.trim()
          : (rule.style && Array.isArray(rule.style.cssProperties)
            ? rule.style.cssProperties
              .filter(p => p && p.name && !p.disabled && p.value !== undefined)
              .map(p => `${p.name}: ${p.value};`)
              .join("\n  ")
            : "");
        if (!selectorText && !styleText) continue;

        let sourceUrl = "";
        let sourceLine = null;
        if (rule.styleSheetId) {
          try {
            const header = this._getStyleSheetMeta(rule.styleSheetId);
            sourceUrl = header.sourceURL || "";
          } catch {
            // Ignore missing header
          }
        }
        if (rule.style && rule.style.range) {
          sourceLine = rule.style.range.startLine + 1;
        }

        matchedRules.push({
          selector: selectorText,
          origin,
          sourceUrl,
          sourceLine,
          cssText: styleText
        });
      }
    }

    const computedAll = (computedRes && Array.isArray(computedRes.computedStyle))
      ? computedRes.computedStyle
      : [];
    const interestingProps = new Set([
      "display", "position", "top", "right", "bottom", "left", "z-index",
      "width", "height", "min-width", "max-width", "min-height", "max-height",
      "margin-top", "margin-right", "margin-bottom", "margin-left",
      "padding-top", "padding-right", "padding-bottom", "padding-left",
      "color", "background-color", "background-image",
      "font-family", "font-size", "font-weight", "line-height", "text-align",
      "border", "border-radius", "opacity", "overflow", "flex-direction", "justify-content", "align-items", "gap"
    ]);
    const computed = computedAll.filter(p => interestingProps.has(p.name));

    const box = boxRes && boxRes.model ? {
      width: Math.round(boxRes.model.width || 0),
      height: Math.round(boxRes.model.height || 0)
    } : null;

    // Extract related URLs referenced on or inside this node
    const relatedUrls = [];
    for (const attr of attributes) {
      if (["href", "src", "poster", "action", "srcset", "data-src"].includes(attr.name.toLowerCase()) && attr.value) {
        try {
          const resolved = new URL(attr.value, this.webContents.getURL()).toString();
          relatedUrls.push({ attr: attr.name, url: resolved });
        } catch {
          relatedUrls.push({ attr: attr.name, url: attr.value });
        }
      }
    }

    return {
      nodeId: id,
      tagName,
      selector,
      attributes,
      inlineStyle,
      outerHTML: outerHTML || "",
      matchedRules,
      computed,
      computedCount: computedAll.length,
      box,
      relatedUrls,
      pageUrl: this.webContents.getURL()
    };
  }

  _getStyleSheetMeta(styleSheetId) {
    return this.styleSheets.get(styleSheetId) || { sourceURL: "", isInline: false, title: "" };
  }

  /**
   * Edits an element's outerHTML directly in the live in-memory page DOM (never modifies remote server).
   * @param {number} nodeId
   * @param {string} outerHTML
   */
  async setNodeOuterHtml(nodeId, outerHTML) {
    await this._ensureAttached();
    const id = Number(nodeId);
    const parentInfo = await this.webContents.debugger.sendCommand("DOM.describeNode", { nodeId: id, depth: 0 });
    await this.webContents.debugger.sendCommand("DOM.setOuterHTML", {
      nodeId: id,
      outerHTML: String(outerHTML)
    });
    return { ok: true, nodeName: parentInfo?.node?.localName || "element" };
  }

  /**
   * Replaces the live document's <html> element (full-page live preview edit).
   * Never modifies any remote server file; reload reverts immediately.
   * @param {string} fullHtml
   */
  async setDocumentHtml(fullHtml) {
    await this._ensureAttached();
    const { root } = await this.webContents.debugger.sendCommand("DOM.getDocument", { depth: 1 });
    const htmlNode = (root.children || []).find(n => n.nodeType === 1 && String(n.localName || n.nodeName).toLowerCase() === "html")
      || await this.webContents.debugger.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector: "html" }).then(r => ({ nodeId: r.nodeId }));

    if (!htmlNode || !htmlNode.nodeId) {
      throw new Error("Could not locate the root <html> element.");
    }

    // Strip leading <!DOCTYPE ...> if present because DOM.setOuterHTML operates on the <html> element.
    const cleaned = String(fullHtml || "").replace(/^\s*<!doctype[^>]*>\s*/i, "");
    await this.webContents.debugger.sendCommand("DOM.setOuterHTML", {
      nodeId: htmlNode.nodeId,
      outerHTML: cleaned
    });
    return { ok: true };
  }

  /**
   * Sets an attribute live on the selected DOM element.
   * @param {number} nodeId
   * @param {string} name
   * @param {string} value
   */
  async setNodeAttribute(nodeId, name, value) {
    await this._ensureAttached();
    const attrName = String(name || "").trim();
    if (!/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(attrName)) {
      throw new TypeError("Invalid HTML attribute name.");
    }
    await this.webContents.debugger.sendCommand("DOM.setAttributeValue", {
      nodeId: Number(nodeId),
      name: attrName,
      value: String(value ?? "")
    });
    return this.getNodeDetails(nodeId);
  }

  /**
   * Removes an attribute live from the selected DOM element.
   * @param {number} nodeId
   * @param {string} name
   */
  async removeNodeAttribute(nodeId, name) {
    await this._ensureAttached();
    await this.webContents.debugger.sendCommand("DOM.removeAttribute", {
      nodeId: Number(nodeId),
      name: String(name || "").trim()
    });
    return this.getNodeDetails(nodeId);
  }

  /**
   * Removes a DOM node from the live in-memory page.
   * @param {number} nodeId
   */
  async removeNode(nodeId) {
    await this._ensureAttached();
    await this.webContents.debugger.sendCommand("DOM.removeNode", {
      nodeId: Number(nodeId)
    });
    await this.clearHighlight().catch(() => {});
    return true;
  }

  /**
   * Injects or updates a live local preview <style> override block in the current page DOM.
   * Runs inside a read/style isolated world with zero Node privileges.
   * @param {string} cssText
   */
  async applyLiveCss(cssText) {
    await this._ensureAttached();
    const frameTree = await this.webContents.debugger.sendCommand("Page.getFrameTree");
    const mainFrameId = frameTree.frameTree.frame.id;
    const { executionContextId } = await this.webContents.debugger.sendCommand("Page.createIsolatedWorld", {
      frameId: mainFrameId,
      worldName: "WebSourceInspectorStyleEdit",
      grantUniveralAccess: false
    });

    const safeCssLiteral = JSON.stringify(String(cssText || ""));
    const expression = `(() => {
      const ID = "__wsi_live_css_override__";
      let style = document.getElementById(ID);
      const css = ${safeCssLiteral};
      if (!css.trim()) {
        if (style) style.remove();
        return { applied: false, length: 0 };
      }
      if (!style) {
        style = document.createElement("style");
        style.id = ID;
        style.setAttribute("data-wsi-live-edit", "true");
        (document.head || document.documentElement).appendChild(style);
      }
      style.textContent = css;
      return { applied: true, length: css.length };
    })()`;

    const evalRes = await this.webContents.debugger.sendCommand("Runtime.evaluate", {
      expression,
      contextId: executionContextId,
      returnByValue: true
    });
    return (evalRes && evalRes.result && evalRes.result.value) || { applied: true, length: 0 };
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

function _highlightConfig() {
  return {
    showInfo: true,
    showStyles: true,
    showRulers: false,
    showExtensionLines: false,
    contentColor: { r: 88, g: 166, b: 255, a: 0.25 },
    paddingColor: { r: 63, g: 185, b: 80, a: 0.22 },
    borderColor: { r: 210, g: 153, b: 34, a: 0.45 },
    marginColor: { r: 248, g: 81, b: 73, a: 0.18 }
  };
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
