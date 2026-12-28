const { app, BrowserWindow, ipcMain, dialog, webContents } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");

let win;
const inspected = new Map(); // webContentsId -> { contents, resources, requests }
const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;

function safeName(url, fallback) {
  try {
    const u = new URL(url);
    let name = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || fallback);
    name = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").slice(0, 120);
    if (!name.includes(".")) name += ".bin";
    return name;
  } catch {
    return fallback;
  }
}

function getTarget(id) {
  const target = inspected.get(Number(id));
  if (!target || target.contents.isDestroyed()) throw new Error("The website tab is no longer available.");
  return target;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1050,
    minHeight: 680,
    backgroundColor: "#10141d",
    title: "WebSource Inspector",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true
    }
  });

  win.loadFile(path.join(__dirname, "index.html"));

  win.webContents.on("will-attach-webview", (_event, webPreferences) => {
    // Never allow the inspected website to gain Node.js access.
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    delete webPreferences.preload;
  });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

ipcMain.handle("inspector:attach", async (_event, id) => {
  const contents = webContents.fromId(Number(id));
  if (!contents) throw new Error("Could not connect to the browser tab.");

  const existing = inspected.get(Number(id));
  if (existing) return true;

  const target = { contents, resources: new Map(), requests: new Map() };
  inspected.set(Number(id), target);

  try {
    if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
    await contents.debugger.sendCommand("Network.enable", {
      maxTotalBufferSize: 50 * 1024 * 1024,
      maxResourceBufferSize: MAX_CAPTURE_BYTES
    });

    contents.debugger.on("message", async (_event, method, params) => {
      if (method === "Network.requestWillBeSent") {
        const req = params.request || {};
        target.requests.set(params.requestId, {
          requestId: params.requestId,
          url: req.url,
          method: req.method,
          type: "Pending",
          status: "—",
          mimeType: "",
          timestamp: Date.now()
        });
        send("network:update", Array.from(target.requests.values()).slice(-500));
      }

      if (method === "Network.responseReceived") {
        const response = params.response || {};
        const item = target.requests.get(params.requestId) || { requestId: params.requestId };
        Object.assign(item, {
          url: response.url || item.url,
          status: response.status,
          mimeType: response.mimeType || "",
          type: params.type || "Other",
          fromDiskCache: !!response.fromDiskCache
        });
        target.requests.set(params.requestId, item);
        target.resources.set(params.requestId, {
          requestId: params.requestId,
          url: response.url,
          mimeType: response.mimeType || "",
          type: params.type || "Other",
          status: response.status,
          body: null,
          base64Encoded: false
        });
        send("network:update", Array.from(target.requests.values()).slice(-500));
      }

      if (method === "Network.loadingFinished") {
        const resource = target.resources.get(params.requestId);
        if (resource && params.encodedDataLength <= MAX_CAPTURE_BYTES) {
          try {
            const result = await contents.debugger.sendCommand("Network.getResponseBody", {
              requestId: params.requestId
            });
            resource.body = result.body;
            resource.base64Encoded = !!result.base64Encoded;
            resource.encodedDataLength = params.encodedDataLength;
          } catch {
            // Some responses are not available from the DevTools buffer.
          }
        }
        send("network:update", Array.from(target.requests.values()).slice(-500));
      }

      if (method === "Network.loadingFailed") {
        const item = target.requests.get(params.requestId);
        if (item) item.status = "Failed";
        send("network:update", Array.from(target.requests.values()).slice(-500));
      }
    });

    contents.on("destroyed", () => {
      try { if (contents.debugger.isAttached()) contents.debugger.detach(); } catch {}
      inspected.delete(Number(id));
    });

    return true;
  } catch (error) {
    inspected.delete(Number(id));
    throw new Error("Inspector connection failed: " + error.message);
  }
});

ipcMain.handle("inspector:snapshot", async (_event, id) => {
  const target = getTarget(id);
  const contents = target.contents;
  const html = await contents.executeJavaScript(
    "document.documentElement ? document.documentElement.outerHTML : ''"
  );

  const styles = await contents.executeJavaScript(`(() => ({
    inline: Array.from(document.querySelectorAll('style')).map((el, i) => ({
      name: 'Inline style ' + (i + 1), text: el.textContent || ''
    })),
    links: Array.from(document.querySelectorAll('link[rel~="stylesheet"]')).map(el => ({
      name: el.href, href: el.href
    }))
  }))()`);

  const scripts = await contents.executeJavaScript(`(() => ({
    inline: Array.from(document.querySelectorAll('script:not([src])')).map((el, i) => ({
      name: 'Inline script ' + (i + 1), text: el.textContent || ''
    })),
    links: Array.from(document.querySelectorAll('script[src]')).map(el => ({
      name: el.src, href: el.src
    }))
  }))()`);

  const captured = Array.from(target.resources.values()).filter(r => r.body !== null);
  const cssResources = captured.filter(r => /css/i.test(r.mimeType) || /\.css(?:[?#]|$)/i.test(r.url));
  const jsResources = captured.filter(r => /javascript|ecmascript/i.test(r.mimeType) || /\.m?js(?:[?#]|$)/i.test(r.url));

  return {
    url: contents.getURL(),
    title: contents.getTitle(),
    html,
    styles,
    scripts,
    cssResources: cssResources.map(({requestId,url,mimeType,body,base64Encoded}) => ({requestId,url,mimeType,body,base64Encoded})),
    jsResources: jsResources.map(({requestId,url,mimeType,body,base64Encoded}) => ({requestId,url,mimeType,body,base64Encoded})),
    resources: captured.length
  };
});

ipcMain.handle("inspector:resources", (_event, id) => {
  const target = getTarget(id);
  return Array.from(target.resources.values()).map(r => ({
    requestId: r.requestId, url: r.url, mimeType: r.mimeType,
    type: r.type, status: r.status, captured: r.body !== null
  }));
});

ipcMain.handle("inspector:network", (_event, id) => {
  const target = getTarget(id);
  return Array.from(target.requests.values()).slice(-500);
});

ipcMain.handle("inspector:export", async (_event, id, selection = "all") => {
  const target = getTarget(id);
  const choice = await dialog.showOpenDialog(win, {
    title: "Choose a folder for exported website resources",
    properties: ["openDirectory", "createDirectory"]
  });
  if (choice.canceled || !choice.filePaths[0]) return { canceled: true };

  const root = choice.filePaths[0];
  const folders = {
    all: ["html", "css", "js", "images", "fonts", "other"],
    images: ["images"],
    fonts: ["fonts"]
  };
  const allowed = folders[selection] || folders.all;
  for (const folder of allowed) await fs.mkdir(path.join(root, folder), { recursive: true });

  let saved = 0, skipped = 0;
  const html = await target.contents.executeJavaScript(
    "document.documentElement ? document.documentElement.outerHTML : ''"
  ).catch(() => "");

  if (selection === "all" && html) {
    await fs.writeFile(path.join(root, "index.html"), html, "utf8");
    saved++;
  }

  for (const resource of target.resources.values()) {
    if (!resource.body) { skipped++; continue; }
    const mime = (resource.mimeType || "").toLowerCase();
    const url = resource.url || "";
    let folder = "other";
    if (mime.includes("text/css") || /\.css(?:[?#]|$)/i.test(url)) folder = "css";
    else if (/javascript|ecmascript/.test(mime) || /\.m?js(?:[?#]|$)/i.test(url)) folder = "js";
    else if (mime.startsWith("image/")) folder = "images";
    else if (/font|woff|ttf|otf/.test(mime) || /\.(woff2?|ttf|otf|eot)(?:[?#]|$)/i.test(url)) folder = "fonts";
    else if (mime.includes("text/html")) { skipped++; continue; }

    if (!allowed.includes(folder)) continue;
    let data;
    try {
      data = resource.base64Encoded
        ? Buffer.from(resource.body, "base64")
        : Buffer.from(resource.body, "utf8");
    } catch { skipped++; continue; }
    if (data.length > MAX_CAPTURE_BYTES) { skipped++; continue; }

    const filename = safeName(url, `resource-${saved}.bin`);
    const destination = path.join(root, folder, filename);
    try {
      await fs.writeFile(destination, data);
      saved++;
    } catch { skipped++; }
  }

  return { canceled: false, saved, skipped, folder: root };
});

ipcMain.handle("browser:open-external", async (_event, url) => {
  const { shell } = require("electron");
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only HTTP and HTTPS links are supported.");
  await shell.openExternal(parsed.toString());
  return true;
});
