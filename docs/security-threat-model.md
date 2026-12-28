# WebSource Inspector — Security & Threat Model

## 1. Security Principles

1. **Strict Process Isolation**: Untrusted web content executes in sandboxed Chromium renderer processes (`WebContentsView`) completely separated from privileged Node.js/Electron APIs and from the application chrome UI.
2. **Least Privilege**: No preload script is injected into inspected websites. The app chrome preload exposes only a narrow, typed API surface—never `ipcRenderer`, `fs`, `path`, `shell`, or `child_process`.
3. **Fail Closed & Validate Everything**: Every IPC message, URL, tab ID, file path, filename, and setting is validated in the Main process before execution.
4. **Privacy by Default**: Sensitive headers (`Cookie`, `Set-Cookie`, `Authorization`, `Proxy-Authorization`, `X-API-Key`, `X-Auth-Token`) and request payloads (POST/PUT/PATCH bodies containing potential credentials or PII) are **redacted or not stored** by default.
5. **No Security Bypassing**: `webSecurity` stays `true`. We never bypass CORS, TLS certificate verification, authentication, paywalls, DRM, or anti-bot gates.

## 2. Electron Security Baseline

| Setting / Control | App Chrome (`BrowserWindow`) | Inspected Tabs (`WebContentsView`) |
|---|---|---|
| `nodeIntegration` | `false` | `false` |
| `nodeIntegrationInWorker` | `false` | `false` |
| `nodeIntegrationInSubFrames` | `false` | `false` |
| `contextIsolation` | `true` | `true` |
| `sandbox` | `true` | `true` |
| `webSecurity` | `true` | `true` |
| `allowRunningInsecureContent` | `false` | `false` |
| `experimentalFeatures` | `false` | `false` |
| `webviewTag` | `false` (disabled) | `false` |
| `preload` | `src/preload/index.js` | **None** |
| Session Partition | Default app UI (local files only) | `persist:wsi-browser` (isolated from UI) |
| Navigation Guard | Locked to local `src/renderer/index.html` | Restricted to `http:` / `https:` / `about:blank` |
| `setWindowOpenHandler` | Denies popups; delegates safe HTTP(S) | Opens safe HTTP(S) in new tab or external browser per policy |
| Permission Handler | Denies all by default | Denies camera, mic, geolocation, notifications, USB, etc. by default |

## 3. Why `WebContentsView` Replaces `<webview>`

The existing starter prototype uses `<webview>` inside `index.html`. Per official Electron documentation, `<webview>` is strongly discouraged because:

- It is instantiated from inside the renderer DOM rather than the Main process.
- Combining `webviewTag: true` with `contextIsolation: true` introduces structural security friction and historical bypass surfaces.
- An XSS bug in the host UI could manipulate `<webview>` DOM attributes.
- It suffers from event-routing, focus, and lifecycle bugs across Chromium major upgrades.

`WebContentsView` (the modern replacement for deprecated `BrowserView`) is created, owned, positioned, guarded, and destroyed exclusively by the Main process.

## 4. STRIDE Threat Model

| Category | Threat | Attack Vector | Mitigation |
|---|---|---|---|
| **Spoofing** | Untrusted webpage spoofs IPC calls to main process | Malicious script attempts to reach app IPC | No preload on `WebContentsView`. Every `ipcMain.handle` verifies `event.sender.id === mainWindow.webContents.id` and `event.senderFrame === mainWindow.webContents.mainFrame` with URL matching bundled `index.html`. |
| **Tampering** | Malicious website title/URL/DOM executes XSS inside Inspector UI | Crafted `<title><img src=x onerror=...></title>`, hostile URLs, CSS/JS content | Renderer builds DOM exclusively with `textContent` / safe DOM APIs (never raw `innerHTML` for untrusted data). Strict CSP (`script-src 'self'`). Monaco Editor runs in read-only mode. |
| **Tampering** | Path traversal / arbitrary file overwrite during Export or Download | URL containing `../../../Windows/System32/evil.dll`, `..\\`, null bytes, `CON`, `NUL`, or long paths | `filename-sanitizer.js` strips path separators, control chars, illegal Windows chars (`<>:"/\|?*`), trailing dots/spaces, prefixes reserved Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`), truncates safely, resolves with `path.resolve()`, and asserts `target.startsWith(exportRoot + path.sep)`. |
| **Information Disclosure** | Leakage of cookies, auth tokens, passwords, or CSRF tokens into memory/exports | User exports a logged-in page with active headers or form POST bodies | Capture manager strips sensitive headers on ingestion by default and skips request `postData`. Manifest excludes request headers and cookies. Settings UI warns explicitly if user opts in to header inspection (never stored in exports by default). |
| **Information Disclosure** | SSRF / local file read via address bar, redirect, or source-map URL | Page links to `file:///C:/Windows/win.ini`, `javascript:...`, or `sourceMappingURL=file:///...` | URL validator allows only `http:` and `https:` (plus `about:blank` internally). Source-map fetcher refuses `file:`, `ftp:`, `javascript:`, and checks response size & Content-Type. `shell.openExternal` allows only `http:` / `https:` with scheme validation. |
| **Denial of Service** | Memory exhaustion / OOM crash on media-heavy or infinite-scroll sites | Hundreds of large images/videos, massive JS bundles, rapid `MutationObserver` loops | Per-resource capture cap (`8 MB`), per-tab total memory budget (`64 MB`) with oldest-body eviction, network list ring buffer (`1,000` entries), DOM debounce (`1,500 ms`), throttled IPC batching (max ~10 updates/sec). |
| **Denial of Service** | Zip bomb / massive export / UI freeze | Large archive expansion or synchronous disk writes | Export streams writes asynchronously with size caps and progress/cancel support; app never auto-extracts archives. ZIP export streams via `archiver` with entry size checks. |
| **Elevation of Privilege** | Compromise of renderer leads to RCE via Node/shell APIs | Malicious page exploits Chromium or escapes sandbox | OS-level Chromium sandbox enabled (`sandbox: true`), `nodeIntegration: false`, up-to-date Electron/Chromium major release, `contextIsolation: true`, no `eval` in Main/Renderer, no `shell.openPath` on untrusted files without user action. |
| **Elevation of Privilege** | Page manipulates CDP or main-process `Runtime.evaluate` prototypes | Inspected site overrides `Array.prototype.map`, `JSON.stringify`, `document.querySelectorAll` | Prefer CDP `DOM` / `Network` domains over `executeJavaScript`. When reading DOM snapshots/mutation events via JS, execute inside a CDP **isolated world** (`Page.createIsolatedWorld`) so page JS cannot tamper with or observe inspector scripts. |

## 5. IPC Security Contract

Every IPC handler in `src/main/ipc-router.js` passes through a single guard wrapper:

1. **Sender verification**: confirm `event.sender === mainWindow.webContents` and sender frame URL is the app's local `index.html`.
2. **Schema validation**: verify payload types, string length caps, numeric ranges, enum allowlists, and active `tabId` existence.
3. **Structured errors**: return sanitized error objects `{ ok: false, error: { code, message } }`—never leak raw stack traces with sensitive local environment details.
4. **No generic passthrough**: never expose `ipc:invoke(channel, ...args)` or `cdp:send(method, params)` to the renderer. Only domain-specific, allowlisted operations exist (e.g., `tabs:navigate`, `network:list`, `export:run`).

## 6. Content Security Policy (App Chrome UI)

The bundled `src/renderer/index.html` enforces a strict CSP:

```http
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self' data:;
worker-src 'self' blob:;
connect-src 'none';
object-src 'none';
base-uri 'none';
frame-ancestors 'none';
```

- `style-src 'unsafe-inline'` and `worker-src 'self' blob:` are strictly scoped to support bundled **Monaco Editor** dynamic stylesheet injection and worker initialization without any CDN.
- `connect-src 'none'` ensures the privileged UI renderer cannot make arbitrary external network requests; all web traffic goes strictly through isolated `WebContentsView` tabs or validated Main-process handlers.

## 7. Permission & External Link Policy

- **Permissions** (`session.setPermissionRequestHandler` & `setPermissionCheckHandler`): deny `media`, `geolocation`, `notifications`, `midi`, `pointerLock`, `openExternal`, `serial`, `hid`, `usb`, `clipboard-sanitized-write` by default on the browser partition.
- **Popups** (`setWindowOpenHandler`): deny native child windows for untrusted pages; safely open valid `http:`/`https:` targets in a new WebSource Inspector tab (capped to prevent popup storms, e.g., max 20 open tabs).
- **Downloads** (`session.on('will-download')`): prompt or save into the user-configured download folder using `filename-sanitizer.js`, show progress and cancel button, never auto-open downloaded executables.
- **External links**: only `http:` and `https:` URLs pass to `shell.openExternal()`, after explicit user action (button or context menu).
