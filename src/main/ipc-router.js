"use strict";

const fs = require("node:fs/promises");
const { ipcMain, clipboard, dialog, net, app } = require("electron");
const { IPC_CHANNELS } = require("../shared/constants");
const { assertTabId, assertClipboardText, isAllowedNavigationUrl } = require("../shared/validation");
const { sanitizeFilename } = require("../shared/filename-sanitizer");
const { detectSourceMapUrl, resolveSourceMapReference, parseSourceMap } = require("../services/source-map-service");
const { createSafeIpcHandler, openExternalSafely } = require("./security-guards");

/**
 * Registers all strictly validated Main-process IPC handlers.
 * @param {object} options
 * @param {() => Electron.BrowserWindow | null} options.getWindow
 * @param {string} options.rendererHtmlPath
 * @param {() => import("./tab-manager").TabManager} options.getTabManager
 */
function registerIpcHandlers({ getWindow, rendererHtmlPath, getTabManager }) {
  const handle = (channel, fn) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, createSafeIpcHandler(getWindow, rendererHtmlPath, fn));
  };

  handle(IPC_CHANNELS.APP_INFO, () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch
  }));

  handle(IPC_CHANNELS.TABS_LIST, () => getTabManager().getState());

  handle(IPC_CHANNELS.TABS_CREATE, (_event, url) => {
    const manager = getTabManager();
    const safeUrl = typeof url === "string" && url.trim() ? url : undefined;
    manager.createTab(safeUrl, { activate: true });
    return manager.getState();
  });

  handle(IPC_CHANNELS.TABS_CLOSE, (_event, rawTabId) => getTabManager().closeTab(assertTabId(rawTabId)));
  handle(IPC_CHANNELS.TABS_SWITCH, (_event, rawTabId) => getTabManager().switchTab(assertTabId(rawTabId)));

  handle(IPC_CHANNELS.TABS_NAVIGATE, (_event, rawTabId, rawInput) => {
    const tabId = assertTabId(rawTabId);
    if (typeof rawInput !== "string") throw new TypeError("URL input must be text.");
    return getTabManager().navigate(tabId, rawInput);
  });

  handle(IPC_CHANNELS.TABS_BACK, (_event, rawTabId) => getTabManager().goBack(assertTabId(rawTabId)));
  handle(IPC_CHANNELS.TABS_FORWARD, (_event, rawTabId) => getTabManager().goForward(assertTabId(rawTabId)));

  handle(IPC_CHANNELS.TABS_RELOAD, (_event, rawTabId, options) => {
    const ignoreCache = Boolean(options && options.ignoreCache);
    return getTabManager().reload(assertTabId(rawTabId), { ignoreCache });
  });

  handle(IPC_CHANNELS.TABS_STOP, (_event, rawTabId) => getTabManager().stop(assertTabId(rawTabId)));
  handle(IPC_CHANNELS.TABS_HOME, (_event, rawTabId) => getTabManager().goHome(assertTabId(rawTabId)));
  handle(IPC_CHANNELS.TABS_ZOOM, (_event, rawTabId, rawPayload) => getTabManager().setZoom(assertTabId(rawTabId), rawPayload));

  handle(IPC_CHANNELS.LAYOUT_SET_VIEWPORT_BOUNDS, (_event, rawBounds) => getTabManager().setViewportBounds(rawBounds));
  handle(IPC_CHANNELS.LAYOUT_SET_VIEWPORT_VISIBLE, (_event, visible) => getTabManager().setViewportVisible(Boolean(visible)));

  handle(IPC_CHANNELS.BROWSER_OPEN_EXTERNAL, async (_event, rawUrl) => openExternalSafely(rawUrl));
  handle(IPC_CHANNELS.BROWSER_COPY_TEXT, (_event, rawText) => {
    clipboard.writeText(assertClipboardText(rawText));
    return true;
  });

  // Inspector (HTML / DOM / CSS / JS / Live Monitoring)
  handle(IPC_CHANNELS.INSPECTOR_ATTACH, async (_event, rawTabId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.attach();
  });

  handle(IPC_CHANNELS.INSPECTOR_GET_DOM_TREE, async (_event, rawTabId, maxDepth) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.getDomTree(maxDepth);
  });

  handle(IPC_CHANNELS.INSPECTOR_GET_LIVE_HTML, async (_event, rawTabId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.getLiveOuterHtml();
  });

  handle(IPC_CHANNELS.INSPECTOR_GET_ORIGINAL_HTML, (_event, rawTabId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.getOriginalHtml();
  });

  handle(IPC_CHANNELS.INSPECTOR_GET_NODE_HTML, async (_event, rawTabId, nodeId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const numNodeId = Number(nodeId);
    if (!Number.isSafeInteger(numNodeId) || numNodeId <= 0) {
      throw new TypeError("Invalid DOM node identifier.");
    }
    return cdp.getNodeOuterHtml(numNodeId);
  });

  handle(IPC_CHANNELS.INSPECTOR_GET_ASSETS, async (_event, rawTabId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.collectStylesAndScripts();
  });

  handle(IPC_CHANNELS.INSPECTOR_SET_LIVE, (_event, rawTabId, options) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.setLiveMonitoring(options && typeof options === "object" ? options : {});
  });

  handle(IPC_CHANNELS.INSPECTOR_SAVE_TEXT, async (_event, payload) => {
    if (!payload || typeof payload !== "object") {
      throw new TypeError("Save payload must be an object.");
    }
    const content = assertClipboardText(payload.content);
    const defaultName = sanitizeFilename(payload.filename || "source.txt", "source.txt");
    const win = getWindow();
    const result = await dialog.showSaveDialog(win, {
      title: "Save Source File",
      defaultPath: defaultName
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    await fs.writeFile(result.filePath, content, "utf8");
    return { canceled: false, filePath: result.filePath };
  });

  handle(IPC_CHANNELS.INSPECTOR_GET_SOURCE_MAP, async (_event, rawTabId, requestId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const resource = cdp.capture.getResourceBody(String(requestId || ""));
    if (!resource || typeof resource.body !== "string") {
      return { available: false, reason: "Resource body is not captured." };
    }
    const text = resource.base64Encoded
      ? Buffer.from(resource.body, "base64").toString("utf8")
      : resource.body;

    const mapRef = detectSourceMapUrl(text, resource.sourceMapHeader);
    const resolved = resolveSourceMapReference(mapRef, resource.url);
    if (resolved.kind === "none") {
      return { available: false, reason: "No sourceMappingURL directive or SourceMap header found." };
    }
    if (resolved.kind === "unsupported") {
      return { available: false, reason: resolved.reason || "Unsupported source map URL." };
    }
    if (resolved.kind === "inline") {
      const parsed = parseSourceMap(resolved.data);
      return parsed.ok
        ? { available: true, kind: "inline", mapUrl: "(inline data URL)", sources: parsed.sources }
        : { available: false, reason: parsed.error };
    }

    if (!isAllowedNavigationUrl(resolved.url)) {
      return { available: false, reason: "Blocked unsafe source map URL." };
    }

    try {
      const mapText = await _fetchTextSafe(resolved.url, 6 * 1024 * 1024, 7000);
      const parsed = parseSourceMap(mapText);
      return parsed.ok
        ? { available: true, kind: "remote", mapUrl: resolved.url, sources: parsed.sources }
        : { available: false, reason: parsed.error };
    } catch (err) {
      return { available: false, reason: `Source map unavailable: ${err.message}` };
    }
  });

  // Live Element Picker & Live Page Editing
  handle(IPC_CHANNELS.INSPECTOR_SET_PICK_MODE, async (_event, rawTabId, enabled) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.setPickMode(Boolean(enabled));
  });

  handle(IPC_CHANNELS.INSPECTOR_GET_NODE_DETAILS, async (_event, rawTabId, nodeId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const numNodeId = Number(nodeId);
    if (!Number.isSafeInteger(numNodeId) || numNodeId <= 0) {
      throw new TypeError("Invalid DOM node identifier.");
    }
    return cdp.getNodeDetails(numNodeId);
  });

  handle(IPC_CHANNELS.INSPECTOR_HIGHLIGHT_NODE, async (_event, rawTabId, nodeId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const numNodeId = Number(nodeId);
    if (!Number.isSafeInteger(numNodeId) || numNodeId <= 0) {
      throw new TypeError("Invalid DOM node identifier.");
    }
    return cdp.highlightNode(numNodeId);
  });

  handle(IPC_CHANNELS.INSPECTOR_CLEAR_HIGHLIGHT, async (_event, rawTabId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.clearHighlight();
  });

  handle(IPC_CHANNELS.INSPECTOR_SET_OUTER_HTML, async (_event, rawTabId, nodeId, outerHTML) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const numNodeId = Number(nodeId);
    if (!Number.isSafeInteger(numNodeId) || numNodeId <= 0) {
      throw new TypeError("Invalid DOM node identifier.");
    }
    return cdp.setNodeOuterHtml(numNodeId, assertClipboardText(outerHTML));
  });

  handle(IPC_CHANNELS.INSPECTOR_SET_DOCUMENT_HTML, async (_event, rawTabId, fullHtml) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.setDocumentHtml(assertClipboardText(fullHtml));
  });

  handle(IPC_CHANNELS.INSPECTOR_SET_ATTRIBUTE, async (_event, rawTabId, nodeId, name, value) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const numNodeId = Number(nodeId);
    if (!Number.isSafeInteger(numNodeId) || numNodeId <= 0) {
      throw new TypeError("Invalid DOM node identifier.");
    }
    if (typeof name !== "string" || name.length > 128) {
      throw new TypeError("Invalid attribute name.");
    }
    return cdp.setNodeAttribute(numNodeId, name, String(value ?? ""));
  });

  handle(IPC_CHANNELS.INSPECTOR_REMOVE_ATTRIBUTE, async (_event, rawTabId, nodeId, name) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const numNodeId = Number(nodeId);
    if (!Number.isSafeInteger(numNodeId) || numNodeId <= 0) {
      throw new TypeError("Invalid DOM node identifier.");
    }
    if (typeof name !== "string" || !name.trim()) {
      throw new TypeError("Invalid attribute name.");
    }
    return cdp.removeNodeAttribute(numNodeId, name);
  });

  handle(IPC_CHANNELS.INSPECTOR_REMOVE_NODE, async (_event, rawTabId, nodeId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    const numNodeId = Number(nodeId);
    if (!Number.isSafeInteger(numNodeId) || numNodeId <= 0) {
      throw new TypeError("Invalid DOM node identifier.");
    }
    return cdp.removeNode(numNodeId);
  });

  handle(IPC_CHANNELS.INSPECTOR_APPLY_LIVE_CSS, async (_event, rawTabId, cssText) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.applyLiveCss(assertClipboardText(cssText));
  });

  // Network & Resources
  handle(IPC_CHANNELS.NETWORK_LIST, (_event, rawTabId, filter) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return {
      stats: cdp.capture.getStats(),
      requests: cdp.capture.listRequests(filter && typeof filter === "object" ? filter : {})
    };
  });

  handle(IPC_CHANNELS.NETWORK_DETAIL, (_event, rawTabId, requestId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.capture.getRequestDetail(String(requestId || ""));
  });

  handle(IPC_CHANNELS.NETWORK_CLEAR, (_event, rawTabId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    cdp.capture.clear({ force: true });
    return {
      stats: cdp.capture.getStats(),
      requests: []
    };
  });

  handle(IPC_CHANNELS.NETWORK_SET_PAUSED, (_event, rawTabId, paused) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    cdp.capture.setPaused(Boolean(paused));
    return cdp.capture.getStats();
  });

  handle(IPC_CHANNELS.NETWORK_SET_PRESERVE, (_event, rawTabId, preserve) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    cdp.capture.setPreserveLog(Boolean(preserve));
    return cdp.capture.getStats();
  });

  handle(IPC_CHANNELS.RESOURCES_LIST, (_event, rawTabId, category) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.capture.listResourcesByCategory(typeof category === "string" ? category : "all");
  });

  handle(IPC_CHANNELS.RESOURCES_GET_BODY, (_event, rawTabId, requestId) => {
    const cdp = getTabManager().getCdpSession(assertTabId(rawTabId));
    return cdp.capture.getResourceBody(String(requestId || ""));
  });
}

function _fetchTextSafe(url, maxBytes, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, method: "GET" });
    const chunks = [];
    let total = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        req.abort();
        reject(new Error("Request timed out."));
      }
    }, timeoutMs);

    req.on("response", res => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(new Error(`HTTP ${res.statusCode}`));
        }
        return;
      }

      res.on("data", chunk => {
        total += chunk.length;
        if (total > maxBytes) {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            req.abort();
            reject(new Error("Source map exceeds maximum allowed size."));
          }
          return;
        }
        chunks.push(chunk);
      });

      res.on("end", () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(Buffer.concat(chunks).toString("utf8"));
        }
      });

      res.on("error", err => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });

    req.on("error", err => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    req.end();
  });
}

module.exports = { registerIpcHandlers };
