"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Note: Preload runs with sandbox: true, so channel constants are intentionally
// declared inline rather than via relative require() (which sandboxed preloads block).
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
  EVENT_TABS_UPDATED: "tabs:updated",
  EVENT_UI_COMMAND: "ui:command",
  EVENT_NOTICE: "app:notice"
});

/**
 * Unwraps the structured IPC response envelope ({ ok, data, error }).
 * @param {Promise<{ ok: boolean, data?: any, error?: { code: string, message: string } }>} promise
 */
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

/**
 * Subscribes safely to an allowlisted Main -> Renderer push channel.
 * Strips the Electron IpcRendererEvent object before invoking the callback.
 * @param {string} channel
 * @param {(payload: any) => void} callback
 * @returns {() => void} Unsubscribe function
 */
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
  events: Object.freeze({
    onTabsUpdated: cb => subscribe(CHANNELS.EVENT_TABS_UPDATED, cb),
    onUiCommand: cb => subscribe(CHANNELS.EVENT_UI_COMMAND, cb),
    onNotice: cb => subscribe(CHANNELS.EVENT_NOTICE, cb)
  })
}));
