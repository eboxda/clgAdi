"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Preload runs with sandbox: true; channel constants stay inline so no relative require() is used.
const CHANNELS = Object.freeze({
  APP_INFO: "app:info",
  TABS_LIST: "tabs:list",
  TABS_CREATE: "tabs:create",
  TABS_CLOSE: "tabs:close",
  TABS_SWITCH: "tabs:switch",
  TABS_NAVIGATE: "tabs:navigate",
  TABS_BACK: "tabs:back",
  TABS_FORWARD: "tabs:forward",
  TABS_RELOAD: "tabs:reload",
  TABS_STOP: "tabs:stop",
  TABS_HOME: "tabs:home",
  TABS_ZOOM: "tabs:zoom",
  LAYOUT_SET_VIEWPORT_BOUNDS: "layout:set-viewport-bounds",
  LAYOUT_SET_VIEWPORT_VISIBLE: "layout:set-viewport-visible",
  BROWSER_OPEN_EXTERNAL: "browser:open-external",
  BROWSER_COPY_TEXT: "browser:copy-text",
  INSPECTOR_ATTACH: "inspector:attach",
  INSPECTOR_GET_DOM_TREE: "inspector:get-dom-tree",
  INSPECTOR_GET_LIVE_HTML: "inspector:get-live-html",
  INSPECTOR_GET_ORIGINAL_HTML: "inspector:get-original-html",
  INSPECTOR_GET_NODE_HTML: "inspector:get-node-html",
  INSPECTOR_GET_ASSETS: "inspector:get-assets",
  INSPECTOR_SET_LIVE: "inspector:set-live",
  INSPECTOR_SAVE_TEXT: "inspector:save-text",
  INSPECTOR_GET_SOURCE_MAP: "inspector:get-source-map",
  INSPECTOR_SET_PICK_MODE: "inspector:set-pick-mode",
  INSPECTOR_GET_NODE_DETAILS: "inspector:get-node-details",
  INSPECTOR_HIGHLIGHT_NODE: "inspector:highlight-node",
  INSPECTOR_CLEAR_HIGHLIGHT: "inspector:clear-highlight",
  INSPECTOR_SET_OUTER_HTML: "inspector:set-outer-html",
  INSPECTOR_SET_DOCUMENT_HTML: "inspector:set-document-html",
  INSPECTOR_SET_ATTRIBUTE: "inspector:set-attribute",
  INSPECTOR_REMOVE_ATTRIBUTE: "inspector:remove-attribute",
  INSPECTOR_REMOVE_NODE: "inspector:remove-node",
  INSPECTOR_APPLY_LIVE_CSS: "inspector:apply-live-css",
  NETWORK_LIST: "network:list",
  NETWORK_DETAIL: "network:detail",
  NETWORK_CLEAR: "network:clear",
  NETWORK_SET_PAUSED: "network:set-paused",
  NETWORK_SET_PRESERVE: "network:set-preserve",
  RESOURCES_LIST: "resources:list",
  RESOURCES_GET_BODY: "resources:get-body",
  EVENT_TABS_UPDATED: "tabs:updated",
  EVENT_UI_COMMAND: "ui:command",
  EVENT_NOTICE: "app:notice",
  EVENT_NETWORK_BATCH: "network:batch",
  EVENT_DOM_CHANGED: "inspector:dom-changed",
  EVENT_CDP_DETACHED: "inspector:detached",
  EVENT_NODE_PICKED: "inspector:node-picked"
});

async function unwrap(promise) {
  const result = await promise;
  if (!result || typeof result !== "object") {
    throw new Error("Invalid response from main process.");
  }
  if (!result.ok) {
    const err = new Error(result.error && result.error.message ? result.error.message : "Operation failed.");
    err.code = result.error && result.error.code ? result.error.code : "ERROR";
    throw err;
  }
  return result.data;
}

function subscribe(channel, callback) {
  if (typeof callback !== "function") {
    throw new TypeError("Listener callback must be a function.");
  }
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("wsi", Object.freeze({
  app: Object.freeze({
    getInfo: () => unwrap(ipcRenderer.invoke(CHANNELS.APP_INFO))
  }),
  tabs: Object.freeze({
    list: () => unwrap(ipcRenderer.invoke(CHANNELS.TABS_LIST)),
    create: url => unwrap(ipcRenderer.invoke(CHANNELS.TABS_CREATE, url)),
    close: tabId => unwrap(ipcRenderer.invoke(CHANNELS.TABS_CLOSE, tabId)),
    switch: tabId => unwrap(ipcRenderer.invoke(CHANNELS.TABS_SWITCH, tabId)),
    navigate: (tabId, input) => unwrap(ipcRenderer.invoke(CHANNELS.TABS_NAVIGATE, tabId, input)),
    back: tabId => unwrap(ipcRenderer.invoke(CHANNELS.TABS_BACK, tabId)),
    forward: tabId => unwrap(ipcRenderer.invoke(CHANNELS.TABS_FORWARD, tabId)),
    reload: (tabId, options) => unwrap(ipcRenderer.invoke(CHANNELS.TABS_RELOAD, tabId, options)),
    stop: tabId => unwrap(ipcRenderer.invoke(CHANNELS.TABS_STOP, tabId)),
    home: tabId => unwrap(ipcRenderer.invoke(CHANNELS.TABS_HOME, tabId)),
    zoom: (tabId, payload) => unwrap(ipcRenderer.invoke(CHANNELS.TABS_ZOOM, tabId, payload))
  }),
  layout: Object.freeze({
    setViewportBounds: bounds => unwrap(ipcRenderer.invoke(CHANNELS.LAYOUT_SET_VIEWPORT_BOUNDS, bounds)),
    setViewportVisible: visible => unwrap(ipcRenderer.invoke(CHANNELS.LAYOUT_SET_VIEWPORT_VISIBLE, visible))
  }),
  browser: Object.freeze({
    openExternal: url => unwrap(ipcRenderer.invoke(CHANNELS.BROWSER_OPEN_EXTERNAL, url)),
    copyText: text => unwrap(ipcRenderer.invoke(CHANNELS.BROWSER_COPY_TEXT, text))
  }),
  inspector: Object.freeze({
    attach: tabId => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_ATTACH, tabId)),
    getDomTree: (tabId, maxDepth) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_GET_DOM_TREE, tabId, maxDepth)),
    getLiveHtml: tabId => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_GET_LIVE_HTML, tabId)),
    getOriginalHtml: tabId => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_GET_ORIGINAL_HTML, tabId)),
    getNodeHtml: (tabId, nodeId) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_GET_NODE_HTML, tabId, nodeId)),
    getAssets: tabId => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_GET_ASSETS, tabId)),
    setLive: (tabId, options) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_SET_LIVE, tabId, options)),
    saveText: payload => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_SAVE_TEXT, payload)),
    getSourceMap: (tabId, requestId) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_GET_SOURCE_MAP, tabId, requestId)),
    setPickMode: (tabId, enabled) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_SET_PICK_MODE, tabId, enabled)),
    getNodeDetails: (tabId, nodeId) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_GET_NODE_DETAILS, tabId, nodeId)),
    highlightNode: (tabId, nodeId) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_HIGHLIGHT_NODE, tabId, nodeId)),
    clearHighlight: tabId => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_CLEAR_HIGHLIGHT, tabId)),
    setOuterHtml: (tabId, nodeId, outerHTML) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_SET_OUTER_HTML, tabId, nodeId, outerHTML)),
    setDocumentHtml: (tabId, fullHtml) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_SET_DOCUMENT_HTML, tabId, fullHtml)),
    setAttribute: (tabId, nodeId, name, value) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_SET_ATTRIBUTE, tabId, nodeId, name, value)),
    removeAttribute: (tabId, nodeId, name) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_REMOVE_ATTRIBUTE, tabId, nodeId, name)),
    removeNode: (tabId, nodeId) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_REMOVE_NODE, tabId, nodeId)),
    applyLiveCss: (tabId, cssText) => unwrap(ipcRenderer.invoke(CHANNELS.INSPECTOR_APPLY_LIVE_CSS, tabId, cssText))
  }),
  network: Object.freeze({
    list: (tabId, filter) => unwrap(ipcRenderer.invoke(CHANNELS.NETWORK_LIST, tabId, filter)),
    detail: (tabId, requestId) => unwrap(ipcRenderer.invoke(CHANNELS.NETWORK_DETAIL, tabId, requestId)),
    clear: tabId => unwrap(ipcRenderer.invoke(CHANNELS.NETWORK_CLEAR, tabId)),
    setPaused: (tabId, paused) => unwrap(ipcRenderer.invoke(CHANNELS.NETWORK_SET_PAUSED, tabId, paused)),
    setPreserve: (tabId, preserve) => unwrap(ipcRenderer.invoke(CHANNELS.NETWORK_SET_PRESERVE, tabId, preserve))
  }),
  resources: Object.freeze({
    list: (tabId, category) => unwrap(ipcRenderer.invoke(CHANNELS.RESOURCES_LIST, tabId, category)),
    getBody: (tabId, requestId) => unwrap(ipcRenderer.invoke(CHANNELS.RESOURCES_GET_BODY, tabId, requestId))
  }),
  events: Object.freeze({
    onTabsUpdated: cb => subscribe(CHANNELS.EVENT_TABS_UPDATED, cb),
    onUiCommand: cb => subscribe(CHANNELS.EVENT_UI_COMMAND, cb),
    onNotice: cb => subscribe(CHANNELS.EVENT_NOTICE, cb),
    onNetworkBatch: cb => subscribe(CHANNELS.EVENT_NETWORK_BATCH, cb),
    onDomChanged: cb => subscribe(CHANNELS.EVENT_DOM_CHANGED, cb),
    onCdpDetached: cb => subscribe(CHANNELS.EVENT_CDP_DETACHED, cb),
    onNodePicked: cb => subscribe(CHANNELS.EVENT_NODE_PICKED, cb)
  })
}));
