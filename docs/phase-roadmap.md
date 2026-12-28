# WebSource Inspector — Phase Roadmap, Project Tree & Dependency Selection

## 1. Verified Environment

Checked on this Windows host before locking versions:

- **OS**: Windows (PowerShell 5.1)
- **Host Node.js**: `v26.12.1` (satisfies `electron@45.8.2` and modern `electron-builder` requirements `>= 22.12.0`)
- **Host npm**: `11.20.0`
- **Existing starter**: `E:\26mca091\websource-inspector\` (kept intact during Phase 1; migrated cleanly in Phase 2)

## 2. Dependency Selection (Verified Against Live npm Registry)

| Package | Version | Scope | Why Selected | Compatibility Notes |
|---|---|---|---|---|
| `electron` | `^45.8.2` | `devDependencies` | Latest stable Electron (Chromium M156, embedded Node.js `v24.22.0`) with full `WebContentsView` support | `engines: >= 22.12.0` |
| `electron-builder` | `^26.18.0` | `devDependencies` | Latest stable Windows x64 NSIS packager (no prerelease churn) | `engines: >= 14.0.0` |
| `monaco-editor` | `^0.58.0` | `dependencies` | Industry-standard local code viewer/editor with HTML, CSS, JS, JSON syntax highlighting, find, wrap, themes | Bundled locally under `vendor/monaco` via copy script (zero CDN) |
| `archiver` | `^8.0.0` | `dependencies` | Streaming ZIP archive generator for Phase 7 Export Manager | ESM-only (`type: "module"`); load via `await import("archiver")` inside async CommonJS service (works in Node 24/26) |
| `eslint` | `^10.17.0` | `devDependencies` | Flat-config linting (`eslint.config.js`) for JS code quality | Runs on host Node `v26.12.1` |
| `playwright-core` | `^1.66.1` | `devDependencies` | Electron desktop automation smoke tests (`_electron.launch`) in Phase 9 | Optional download-free core API |
| Built-in `node:test` / `node:assert` | Node built-in | Testing | Fast zero-dependency unit and integration test runner | Works directly in Node 24/26 |
| Built-in `node:crypto` / `node:http` / `node:fs/promises` | Node built-in | Runtime & Tests | SHA-256 collision hashes, local test fixture server, async safe filesystem I/O | Zero supply-chain bloat |

> **Deliberately avoided**: `<webview>` wrapper packages, unmaintained third-party beautifiers requiring `eval`, Electron remote module (`@electron/remote`), CDN-hosted Monaco/icons, and untrusted native C++ addons requiring Visual Studio build tools.

## 3. Target Project Structure

```text
websource-inspector/
├── package.json
├── package-lock.json
├── eslint.config.js
├── .gitignore
├── README.md
├── build/
│   ├── icon.ico                      # Windows app icon (placeholder -> production icon)
│   └── icon.png                      # 512x512 source icon
├── scripts/
│   ├── copy-monaco.js                # Copies monaco-editor/min/vs into src/renderer/vendor/monaco
│   └── generate-icon.js              # Generates clean placeholder PNG/ICO icon assets
├── docs/
│   ├── requirements.md               # Phase 1: FR/NFR matrix & technical truths
│   ├── architecture.md               # Phase 1: Process model, WebContentsView, CDP, IPC
│   ├── security-threat-model.md      # Phase 1: STRIDE threat model & Electron baseline
│   ├── phase-roadmap.md              # Phase 1: This document
│   ├── troubleshooting.md            # Phase 9: Common Windows / CDP / packaging issues
│   └── build-guide.md                # Phase 9: Installer build & release checklist
├── src/
│   ├── main/
│   │   ├── index.js                  # App lifecycle, single-instance lock, startup checks
│   │   ├── window-manager.js         # Primary BrowserWindow, strict CSP, layout bounds
│   │   ├── tab-manager.js            # WebContentsView pool, navigation, zoom, popups, favicon
│   │   ├── security-guards.js        # Sender verification, URL policy, permission handler
│   │   ├── download-manager.js       # will-download tracking, safe naming, progress/cancel
│   │   ├── menu-builder.js           # Native app & context menus (Edit/Inspect/Open External)
│   │   └── ipc-router.js             # Validated IPC registration for all channel namespaces
│   ├── preload/
│   │   └── index.js                  # Isolated contextBridge ('window.wsi') for chrome UI only
│   ├── renderer/
│   │   ├── index.html                # Strict CSP shell layout
│   │   ├── styles/
│   │   │   ├── tokens.css            # Dark, light & high-contrast theme CSS variables
│   │   │   ├── layout.css            # Chrome, tabs, split panes, status bar
│   │   │   └── inspector.css         # DOM tree, network table, resource cards, forms
│   │   ├── state/
│   │   │   └── store.js              # Lightweight reactive UI state store
│   │   ├── components/
│   │   │   ├── tab-bar.js            # Multi-tab bar, favicons, loading spinners, close/new
│   │   │   ├── toolbar.js            # Back/forward/reload/stop/home, address bar, zoom, bookmark
│   │   │   ├── split-pane.js         # Resizable browser/inspector divider + bounds reporter
│   │   │   ├── status-bar.js         # Active URL, memory budget, live state, security badge
│   │   │   ├── html-inspector.js     # Live DOM tree, search, expand/collapse, Original vs Live
│   │   │   ├── css-inspector.js      # Stylesheet & inline style browser
│   │   │   ├── js-inspector.js       # External/inline scripts & source map indicator
│   │   │   ├── code-viewer.js        # Local Monaco Editor wrapper (find, wrap, copy, theme)
│   │   │   ├── network-monitor.js    # Filterable CDP request table, detail drawer, pause/clear
│   │   │   ├── resource-manager.js   # Categorized assets, image previews, individual/category save
│   │   │   ├── export-panel.js       # Folder/ZIP export, rewrite toggle, manifest summary
│   │   │   ├── bookmarks-history.js  # Bookmarks, history, and downloads drawer
│   │   │   └── settings-panel.js     # Persistent app settings & privacy controls
│   │   ├── vendor/
│   │   │   └── monaco/               # Copied locally by scripts/copy-monaco.js (gitignored)
│   │   ├── icons.js                  # Consistent inline SVG icon helpers
│   │   └── app.js                    # Renderer bootstrap & IPC event wiring
│   ├── services/
│   │   ├── cdp-client.js             # Debugger attach/detach, Network/DOM/Page events, isolated world
│   │   ├── capture-manager.js        # Per-tab bounded ring buffer, LRU byte budget, redaction
│   │   ├── resource-classifier.js    # Categorization (html/css/js/images/fonts/media/other)
│   │   ├── source-map-service.js     # SourceMap header/comment parser & safe loader
│   │   ├── export-manager.js         # Safe writes, collision hashing, manifest.json, rewriting, ZIP
│   │   ├── settings-store.js         # Atomic JSON persistence + schema defaults
│   │   ├── bookmarks-store.js        # Atomic bookmarks store
│   │   └── history-store.js          # Atomic history store with retention cap
│   └── shared/
│       ├── constants.js              # IPC channel names, limits, defaults, MIME category enums
│       ├── validation.js             # URL validator, search fallback, IPC input guards
│       ├── filename-sanitizer.js     # Windows-safe names, reserved names, traversal guard
│       ├── mime.js                   # MIME normalization & extension mapping
│       └── redaction.js              # Sensitive header/token redaction helper
└── tests/
    ├── unit/
    │   ├── validation.test.js        # URL & IPC validation tests
    │   ├── filename-sanitizer.test.js# Traversal, Windows reserved names, collisions
    │   ├── mime-classifier.test.js   # MIME & resource category tests
    │   ├── capture-manager.test.js   # Buffer bounds, LRU eviction, redaction tests
    │   └── export-manager.test.js    # Manifest, collision naming, reference rewriting, path guard
    ├── integration/
    │   ├── cdp-fixture.test.js       # Local test server integration tests
    │   └── app-smoke.test.js         # Playwright Electron launch & core workflow smoke test
    └── fixtures/
        └── test-site/                # Local site with HTML, inline/ext CSS/JS, map, img, font, 302, DOM mutation
```

> **Note on existing starter files in `src/`**: During Phase 1, the existing `src/main.js`, `src/preload.js`, `src/renderer.js`, `src/index.html`, and `src/styles.css` remain untouched. In Phase 2, we will archive/migrate them cleanly into the modular `src/main/`, `src/preload/`, and `src/renderer/` layout while retaining every existing capability.

## 4. Phased Implementation Plan

| Phase | Deliverables | Key Verification Gate |
|---|---|---|
| **Phase 1 (Current)** | Requirements, architecture, STRIDE threat model, project tree, verified dependency selection, complete docs | User review & confirmation |
| **Phase 2** | Initialize upgraded `package.json`, ESLint, `src/shared/` helpers, secure `BrowserWindow` + `WebContentsView` tab manager, navigation/URL/search fallback, toolbar, tabs, progress bar, title/favicon, split-pane layout, context menu, safe external links, `node:test` unit tests for `validation`, `filename-sanitizer`, `mime` | App launches cleanly, browses HTTP/HTTPS, multi-tab works, unit tests pass, `eslint` clean |
| **Phase 3** | CDP attach/detach (`cdp-client.js`), HTML DOM Inspector (`html-inspector.js`), Live DOM vs Original HTML toggle, expand/collapse tree, search, copy element/full DOM, save HTML, isolated-world `MutationObserver` + debounced live monitoring with pause/resume | Verified on dynamic DOM test page; zero Node privileges in inspected tab |
| **Phase 4** | Local Monaco Editor integration (`copy-monaco.js`, `code-viewer.js`), CSS Inspector (linked, inline `<style>`, inline `style=""`, cross-origin unavailable indicator), JS Inspector (external, inline, accessible source maps labeled clearly) | Syntax highlighting, find, wrap, copy, theme sync, read-only badge all working |
| **Phase 5** | Network Monitor (`capture-manager.js`, `redaction.js`, `network-monitor.js`): redirects, status, method, MIME, type, size, timing, initiator, cache status, failures, filtering, clear, pause, bounded memory eviction, default redaction | Verified memory cap & redaction in unit tests + real HTTP redirect/404 requests |
| **Phase 6** | Resource Manager (`resource-classifier.js`, `resource-manager.js`): categorized assets, image previews, metadata/URLs, individual & category downloads using safe filenames & traversal guard | Image previews render safely; downloads land safely with sanitized names |
| **Phase 7** | Export Manager (`export-manager.js`, `export-panel.js`): Download All folder layout, `manifest.json`, collision hashing, optional offline reference rewriting with unmapped report, streaming ZIP export (`archiver@8`) | Verified exported tree, valid `manifest.json`, valid ZIP, offline rewriting test passes |
| **Phase 8** | Settings panel & atomic persistence, bookmarks, history, download manager drawer, keyboard shortcuts, themes (dark/light/high-contrast), ARIA accessibility polish, empty/error states | Settings persist across restarts; privacy clear works; keyboard nav works |
| **Phase 9** | Local fixture site, full unit + integration + Playwright Electron smoke tests, bug fixes, `icon.ico`, `electron-builder` Windows x64 NSIS installer, `README.md`, `troubleshooting.md`, `build-guide.md` | All tests green; NSIS installer builds cleanly in `release/` |
