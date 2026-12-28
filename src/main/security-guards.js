"use strict";

const { pathToFileURL } = require("node:url");
const { shell } = require("electron");
const { isSafeExternalUrl } = require("../shared/validation");

const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join("; ");

/**
 * Checks whether an IPC event originated strictly from the trusted app chrome main frame.
 * @param {Electron.IpcMainInvokeEvent} event
 * @param {Electron.BrowserWindow | null} mainWindow
 * @param {string} expectedHtmlPath
 * @returns {boolean}
 */
function isTrustedIpcEvent(event, mainWindow, expectedHtmlPath) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (!event || !event.sender || event.sender.id !== mainWindow.webContents.id) return false;
  if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) return false;

  const expectedUrl = pathToFileURL(expectedHtmlPath).toString();
  const actualUrl = String(event.senderFrame.url || "").split("#")[0].split("?")[0];
  return actualUrl === expectedUrl;
}

/**
 * Wraps an IPC handler with sender verification and structured error handling.
 * @param {() => Electron.BrowserWindow | null} getWindow
 * @param {string} expectedHtmlPath
 * @param {(event: Electron.IpcMainInvokeEvent, ...args: any[]) => Promise<any> | any} handler
 */
function createSafeIpcHandler(getWindow, expectedHtmlPath, handler) {
  return async (event, ...args) => {
    if (!isTrustedIpcEvent(event, getWindow(), expectedHtmlPath)) {
      return {
        ok: false,
        error: { code: "FORBIDDEN_SENDER", message: "Rejected IPC call from untrusted context." }
      };
    }

    try {
      const data = await handler(event, ...args);
      return { ok: true, data };
    } catch (err) {
      const code = err instanceof TypeError || err instanceof RangeError ? "INVALID_ARGUMENT" : "INTERNAL_ERROR";
      const message = err && typeof err.message === "string"
        ? err.message
        : "Unexpected application error.";
      return { ok: false, error: { code, message } };
    }
  };
}

/**
 * Hardens the isolated browser session used by untrusted WebContentsView tabs.
 * Denies intrusive permissions by default without weakening webSecurity or CORS.
 * @param {Electron.Session} browserSession
 */
function hardenBrowserSession(browserSession) {
  browserSession.setPermissionCheckHandler(() => false);
  browserSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
}

/**
 * Hardens the primary app UI session with strict CSP headers and permission denials.
 * @param {Electron.Session} appSession
 */
function hardenAppSession(appSession) {
  appSession.setPermissionCheckHandler(() => false);
  appSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  appSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.startsWith("file://")) {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [APP_CSP]
        }
      });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });
}

/**
 * Opens only validated HTTP/HTTPS links in the OS default browser.
 * @param {unknown} rawUrl
 * @returns {Promise<boolean>}
 */
async function openExternalSafely(rawUrl) {
  if (!isSafeExternalUrl(rawUrl)) {
    throw new TypeError("Only HTTP and HTTPS links can be opened externally.");
  }
  await shell.openExternal(String(rawUrl).trim());
  return true;
}

module.exports = {
  APP_CSP,
  isTrustedIpcEvent,
  createSafeIpcHandler,
  hardenBrowserSession,
  hardenAppSession,
  openExternalSafely
};
