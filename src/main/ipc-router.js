"use strict";

const { ipcMain, clipboard, app } = require("electron");
const { IPC_CHANNELS } = require("../shared/constants");
const { assertTabId, assertClipboardText } = require("../shared/validation");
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

  handle(IPC_CHANNELS.TABS_LIST, () => {
    return getTabManager().getState();
  });

  handle(IPC_CHANNELS.TABS_CREATE, (_event, url) => {
    const manager = getTabManager();
    const safeUrl = typeof url === "string" && url.trim() ? url : undefined;
    manager.createTab(safeUrl, { activate: true });
    return manager.getState();
  });

  handle(IPC_CHANNELS.TABS_CLOSE, (_event, rawTabId) => {
    return getTabManager().closeTab(assertTabId(rawTabId));
  });

  handle(IPC_CHANNELS.TABS_SWITCH, (_event, rawTabId) => {
    return getTabManager().switchTab(assertTabId(rawTabId));
  });

  handle(IPC_CHANNELS.TABS_NAVIGATE, (_event, rawTabId, rawInput) => {
    const tabId = assertTabId(rawTabId);
    if (typeof rawInput !== "string") {
      throw new TypeError("URL input must be text.");
    }
    return getTabManager().navigate(tabId, rawInput);
  });

  handle(IPC_CHANNELS.TABS_BACK, (_event, rawTabId) => {
    return getTabManager().goBack(assertTabId(rawTabId));
  });

  handle(IPC_CHANNELS.TABS_FORWARD, (_event, rawTabId) => {
    return getTabManager().goForward(assertTabId(rawTabId));
  });

  handle(IPC_CHANNELS.TABS_RELOAD, (_event, rawTabId, options) => {
    const ignoreCache = Boolean(options && options.ignoreCache);
    return getTabManager().reload(assertTabId(rawTabId), { ignoreCache });
  });

  handle(IPC_CHANNELS.TABS_STOP, (_event, rawTabId) => {
    return getTabManager().stop(assertTabId(rawTabId));
  });

  handle(IPC_CHANNELS.TABS_HOME, (_event, rawTabId) => {
    return getTabManager().goHome(assertTabId(rawTabId));
  });

  handle(IPC_CHANNELS.TABS_ZOOM, (_event, rawTabId, rawPayload) => {
    return getTabManager().setZoom(assertTabId(rawTabId), rawPayload);
  });

  handle(IPC_CHANNELS.LAYOUT_SET_VIEWPORT_BOUNDS, (_event, rawBounds) => {
    return getTabManager().setViewportBounds(rawBounds);
  });

  handle(IPC_CHANNELS.LAYOUT_SET_VIEWPORT_VISIBLE, (_event, visible) => {
    return getTabManager().setViewportVisible(Boolean(visible));
  });

  handle(IPC_CHANNELS.BROWSER_OPEN_EXTERNAL, async (_event, rawUrl) => {
    return openExternalSafely(rawUrl);
  });

  handle(IPC_CHANNELS.BROWSER_COPY_TEXT, (_event, rawText) => {
    clipboard.writeText(assertClipboardText(rawText));
    return true;
  });
}

module.exports = { registerIpcHandlers };
