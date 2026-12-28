# WebSource Inspector — Architecture Design

## 1. High-Level Process Architecture

```mermaid
flowchart TB
  subgraph Main["Main Process (Node.js + Electron)"]
    App["Lifecycle & Window Manager"]
    TabMgr["Tab Manager (WebContentsView)"]
    NavGuard["URL & Permission Guards"]
    CDP["CDP Service (Network / DOM / Page)"]
    Capture["Bounded Capture Store & Redactor"]
    Export["Export Manager (Folder / Manifest / ZIP)"]
    Stores["Settings / Bookmarks / History Stores"]
    IPC["Validated IPC Router"]
  end

  subgraph Preload["Isolated Preload Bridge"]
    Bridge["contextBridge ('window.wsi')"]
  end

  subgraph Chrome["App Chrome Renderer (Strict CSP)"]
    UI["Browser Toolbar & Tab Strip"]
    Layout["Split-Pane Layout Controller"]
    DOMPane["HTML DOM Inspector"]
    CodePane["CSS/JS Inspector + Monaco Editor"]
    NetPane["Network Monitor Table"]
    ResPane["Resource Manager & Previews"]
    ExpPane["Export / Settings / History Views"]
  end

  subgraph Tabs["Untrusted Website Tabs (Sandboxed WebContentsView)"]
    Tab1["Tab 1 Renderer (no preload, no Node)"]
    Tab2["Tab 2 Renderer (no preload, no Node)"]
  end

  Chrome <-->|"Typed IPC"| Bridge
  Bridge <-->|"Validated Channels"| IPC
  IPC --> App
  IPC --> TabMgr
  IPC --> Capture
  IPC --> Export
  IPC --> Stores
  TabMgr --> NavGuard
  TabMgr --> Tab1
  TabMgr --> Tab2
  CDP <-->|"webContents.debugger (1.3)"| Tab1
  CDP <-->|"webContents.debugger (1.3)"| Tab2
  CDP --> Capture
  Capture --> Export
```

## 2. Responsibility Boundaries

| Layer | Directory | Allowed Capabilities | Forbidden Capabilities |
|---|---|---|---|
| **Main** | `src/main/` | Electron APIs, `WebContentsView`, `webContents.debugger`, validated `fs`, dialogs, `session`, `Menu` | Untrusted JS execution in Node context; storing unredacted credentials by default |
| **Services** | `src/services/` | Pure Node.js logic (capture buffer, redaction, MIME classifier, source maps, export/manifest/ZIP, JSON stores) | Importing Electron UI window globals (kept testable via `node --test`) |
| **Shared** | `src/shared/` | Constants, IPC channel names, URL validator, filename sanitizer, MIME helpers, input schemas | Node-only `fs` or Electron imports (safe for main, renderer, and tests) |
| **Preload** | `src/preload/` | Narrow `contextBridge.exposeInMainWorld('wsi', ...)` forwarding validated channels | Exposing raw `ipcRenderer`, `fs`, `path`, `process`, or arbitrary invoke passthrough |
| **Renderer** | `src/renderer/` | UI components, state store, Monaco Editor (local bundle), `ResizeObserver` viewport sync | Node.js access, direct network fetches (`connect-src 'none'`), raw `innerHTML` with untrusted content |
| **Inspected Tabs** | `WebContentsView` | Standard sandboxed Chromium browsing | Preload scripts, Node integration, access to app IPC or app files |

## 3. Window & Split-Pane Layout Strategy (`WebContentsView`)

Because `WebContentsView` is a native Chromium view layered **above** HTML rendered in `BrowserWindow`:

1. **Top Browser Chrome** (`~82–108 px` fixed height): tab strip, navigation bar, address bar, progress bar, bookmark button.
2. **Center Workspace** (resizable split layout using `SplitController`):
   - **Left/Top Pane**: empty placeholder `<div id="viewport-slot">` whose `getBoundingClientRect()` (converted to integer DIP coordinates via `ResizeObserver` + `window.devicePixelRatio` awareness) is sent to Main via `layout:set-viewport-bounds`. Main sizes the active tab's `WebContentsView` to match exactly.
   - **Right/Bottom Pane**: Inspector panel (HTML, CSS, JS, Network, Resources, Export) rendered natively inside the app chrome HTML—never obscured by `WebContentsView`.
3. **Bottom Status Bar** (`24 px`): tab URL/status, live monitoring indicator, capture memory usage, network count, security badge.
4. **Overlays & Dialogs** (Settings, Bookmarks, History, Confirmations):
   - Rendered as full-height inspector/chrome workspace modes (or temporarily invoking `layout:set-viewport-visible(false)` when a modal overlay opens) so native `WebContentsView` surfaces **never** bleed through overlays.
   - Right-click context menus use native Electron `Menu.popup()` for crisp Windows UX and proper z-order.

## 4. Chrome DevTools Protocol (CDP) & Capture Pipeline

Each tab owns a dedicated `TabSession` managed by `src/services/cdp-client.js`:

1. **Attach**: `contents.debugger.attach('1.3')` once per `WebContentsView`. Cleanly handles already-attached or detached events (e.g., if user opens native DevTools, surface a clear non-fatal notice and allow re-attach).
2. **Enable Domains**:
   - `Network.enable({ maxTotalBufferSize, maxResourceBufferSize })`
   - `Page.enable()`
   - `DOM.enable()`
3. **Network Event Flow**:
   - `Network.requestWillBeSent` → record request metadata (`requestId`, `url`, `method`, `initiator`, `timestamp`, redirect chain if `redirectResponse` present, **redacted** headers—skip `postData` by default).
   - `Network.responseReceived` → record `status`, `statusText`, `mimeType`, `type`, `responseHeaders` (redacted), cache flags (`fromDiskCache`, `fromServiceWorker`, `fromPrefetchCache`), timing summary, `SourceMap` header if present.
   - `Network.loadingFinished` → update `encodedDataLength`; if within per-resource cap and capture enabled, request `Network.getResponseBody` asynchronously. If unavailable (buffer evicted, CORS opaque, stream, 204/304), mark `captureState: 'unavailable'` with explicit reason (`buffer-limit`, `unavailable`, `paused`, `too-large`, `binary-skipped`).
   - `Network.loadingFailed` → record `errorText`, `canceled`, `blockedReason`, status `'Failed'`.
4. **Original HTML vs Live DOM**:
   - **Original HTML Response**: preserved from the main-frame `Document` request's `Network.getResponseBody` captured on navigation.
   - **Live Rendered DOM**: fetched on demand / debounced change via CDP `DOM.getDocument({ depth: -1 })` / `DOM.getOuterHTML({ nodeId })` (or isolated-world `document.documentElement.outerHTML`).
   - **Live Monitoring**: CDP `DOM.documentUpdated` + lightweight `MutationObserver` injected via `Page.createIsolatedWorld` (completely invisible to page scripts, zero Node privileges). Notifications are debounced (`1,500 ms` default), pauseable, and auto-paused when tab is backgrounded.
5. **Bounded Memory Store (`src/services/capture-manager.js`)**:
   - `requests`: ring buffer / ordered `Map` capped at `networkRetentionLimit` (default `1,000`).
   - `resources`: metadata `Map` + body byte counter capped at `maxTotalCaptureBytes` (default `64 MB` per tab). When adding a body would exceed budget, evict the oldest stored bodies (LRU by capture timestamp) while keeping metadata rows intact and marking evicted bodies as `captureState: 'evicted'`.
   - Navigation reset option: preserves history briefly or clears per-tab capture cleanly on top-level navigation (user-configurable "Preserve log").
   - Tab close / app quit: immediately detaches debugger, clears `Map`s, cancels timers, and releases buffers.

## 5. Resource Classification & Source Maps

- **`src/shared/mime.js` + `src/services/resource-classifier.js`** classify every captured resource into one of:
  - `html`, `css`, `js`, `images`, `fonts`, `media`, `other`
  - Priority: (1) normalized MIME type, (2) CDP `resourceType`, (3) URL pathname extension.
- **Source Maps (`src/services/source-map-service.js`)**:
  - Parses `SourceMap` / `X-SourceMap` HTTP headers or trailing `//# sourceMappingURL=...` comment in captured JS/CSS.
  - Supports inline `data:application/json;base64,...` source maps and same/accessible `http:`/`https:` source map URLs (fetched safely via Electron `net.request` in the Main process only when user requests/enables source maps, strictly honoring timeouts, size caps, and protocol allowlists—no auth/CORS bypass).
  - UI clearly tags code as `Delivered (possibly minified)` vs `Source Map (original source if embedded)`.

## 6. Export Manager Pipeline (`src/services/export-manager.js`)

When exporting to a user-selected directory (or `.zip`):

```
<export-root>/
├── index.html                  (Main frame document — Live DOM or Original Response, user selectable)
├── html/                       (Sub-documents / additional HTML captures)
├── css/                        (External stylesheets + optional inline style snapshots)
├── js/                         (External scripts + optional inline script snapshots + accessible .map)
├── images/                     (PNG, JPEG, WebP, GIF, SVG, ICO, AVIF)
├── fonts/                      (WOFF2, WOFF, TTF, OTF, EOT)
├── media/                      (Audio/video captured within size cap)
├── other/                      (JSON, XML, WASM, TXT, misc)
└── manifest.json               (Capture metadata, URL -> local path map, uncaptured/skipped reasons)
```

- **Collision-Free Naming**: if `app.css` already exists for a different URL, append deterministic short hash (`app-a1b2c3d4.css`) derived from SHA-256 of the full URL.
- **Optional Offline Reference Rewriting** (opt-in checkbox, off by default or clearly labeled):
  - Maps original absolute/relative URLs present in `manifest.json` to relative local paths (`./css/...`, `./images/...`, `./fonts/...`) in HTML attributes (`href`, `src`, `srcset`, `poster`) and CSS `url(...)` declarations.
  - Leaves uncaptured external URLs clearly listed in `manifest.json` under `rewriting.unmappedUrls` and displays a post-export summary.
- **ZIP Export**: streams directly using `archiver` (optional user choice: Folder or `.zip` archive).

## 7. Data Persistence (`app.getPath('userData')`)

| File | Contents | Safety Notes |
|---|---|---|
| `settings.json` | Theme, homepage, search engine, download dir, live interval, max capture size, retention limit, privacy flags | Atomic write (`write tmp → rename`), schema-validated defaults on load |
| `bookmarks.json` | Title, validated HTTP(S) URL, favicon data URI (size-capped), createdAt | Deduplicated by URL, max count guard |
| `history.json` | Title, validated HTTP(S) URL, visitedAt, visitCount | Retention cap (e.g., 2,000 entries), one-click clear |

## 8. IPC Channel Namespaces (Planned)

All channel strings live in `src/shared/constants.js`:

- `app:*` — app info, theme, window controls, startup diagnostics
- `tabs:*` — create, close, switch, navigate, back, forward, reload, stop, home, zoom, list
- `layout:*` — `set-viewport-bounds`, `set-viewport-visible`
- `inspector:*` — `attach`, `detach`, `get-dom-tree`, `get-outer-html`, `get-original-html`, `query-selector`, `highlight-node`, `set-live-monitoring`, `get-styles`, `get-scripts`, `get-source-map`
- `network:*` — `list`, `get-detail`, `get-body`, `clear`, `set-paused`, `set-preserve-log`
- `resources:*` — `list`, `get-preview`, `download-one`, `download-category`
- `export:*` — `choose-folder`, `run`, `cancel`
- `browser:*` — `bookmarks:*`, `history:*`, `downloads:*`, `open-external`, `show-context-menu`
- `settings:*` — `get`, `update`, `reset`, `choose-download-dir`

Main → Renderer push events (throttled/batched):
- `tabs:updated`, `tabs:loading-progress`
- `inspector:dom-changed`, `inspector:detached`
- `network:batch`, `resources:updated`
- `export:progress`, `downloads:updated`
