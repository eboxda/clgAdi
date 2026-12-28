"use strict";

const { app, BrowserWindow } = require("electron");
const { IPC_CHANNELS } = require("../shared/constants");
const { createMainWindow, RENDERER_HTML_PATH } = require("./window-manager");
const { TabManager } = require("./tab-manager");
const { registerIpcHandlers } = require("./ipc-router");
const { buildAppMenu, showTabContextMenu } = require("./menu-builder");

let mainWindow = null;
let tabManager = null;

function sendToChrome(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function sendUiCommand(command) {
  sendToChrome(IPC_CHANNELS.EVENT_UI_COMMAND, { command });
}

function initializeApplication() {
  mainWindow = createMainWindow();

  tabManager = new TabManager({
    window: mainWindow,
    onTabsUpdated: state => sendToChrome(IPC_CHANNELS.EVENT_TABS_UPDATED, state),
    onNotice: notice => sendToChrome(IPC_CHANNELS.EVENT_NOTICE, notice),
    onNetworkUpdate: payload => sendToChrome(IPC_CHANNELS.EVENT_NETWORK_BATCH, payload),
    onDomChanged: payload => sendToChrome(IPC_CHANNELS.EVENT_DOM_CHANGED, payload),
    onCdpDetached: payload => sendToChrome(IPC_CHANNELS.EVENT_CDP_DETACHED, payload),
    onNodePicked: payload => sendToChrome(IPC_CHANNELS.EVENT_NODE_PICKED, payload),
    onContextMenu: (params, tab) => {
      showTabContextMenu({
        window: mainWindow,
        tabManager,
        params,
        tab,
        sendUiCommand
      });
    }
  });

  registerIpcHandlers({
    getWindow: () => mainWindow,
    rendererHtmlPath: RENDERER_HTML_PATH,
    getTabManager: () => tabManager
  });

  buildAppMenu({
    getTabManager: () => tabManager,
    sendUiCommand
  });

  // Open initial tab once chrome finishes loading so bounds align cleanly.
  mainWindow.webContents.once("did-finish-load", () => {
    if (tabManager && tabManager.tabs.size === 0) {
      tabManager.createTab("about:blank", { activate: true });
    }
  });

  mainWindow.on("closed", () => {
    if (tabManager) {
      tabManager.destroyAll();
      tabManager = null;
    }
    mainWindow = null;
  });
}

// Enforce single instance for cleaner userData persistence and tab management.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    app.setName("WebSource Inspector");
    initializeApplication();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        initializeApplication();
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
