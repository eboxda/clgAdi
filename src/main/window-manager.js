"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { BrowserWindow } = require("electron");
const { hardenAppSession, openExternalSafely } = require("./security-guards");

const RENDERER_HTML_PATH = path.join(__dirname, "..", "renderer", "index.html");
const PRELOAD_PATH = path.join(__dirname, "..", "preload", "index.js");

/**
 * Creates the hardened primary BrowserWindow that hosts the WebSource Inspector chrome UI.
 * @returns {BrowserWindow}
 */
function createMainWindow() {
  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1020,
    minHeight: 640,
    backgroundColor: "#0e1117",
    title: "WebSource Inspector",
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false
    }
  });

  hardenAppSession(win.webContents.session);

  // Belt-and-suspenders: never permit <webview> tags inside the app chrome.
  win.webContents.on("will-attach-webview", event => {
    event.preventDefault();
  });

  // Lock the app chrome renderer to its local HTML shell.
  const allowedUrl = pathToFileURL(RENDERER_HTML_PATH).toString();
  win.webContents.on("will-navigate", (event, targetUrl) => {
    const cleanTarget = String(targetUrl || "").split("#")[0].split("?")[0];
    if (cleanTarget !== allowedUrl) {
      event.preventDefault();
      openExternalSafely(targetUrl).catch(() => {});
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url).catch(() => {});
    return { action: "deny" };
  });

  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });

  win.loadFile(RENDERER_HTML_PATH);
  return win;
}

module.exports = {
  RENDERER_HTML_PATH,
  PRELOAD_PATH,
  createMainWindow
};
