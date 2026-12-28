# WebSource Inspector — Requirements Specification

## 1. Product Goal

**WebSource Inspector** is a standalone Windows desktop browser built on Electron and Chromium that enables developers, QA engineers, and authorized security researchers to visit websites and inspect, monitor, copy, and export client-side resources delivered to Chromium—including HTML, CSS, JavaScript, images, fonts, media, and network metadata.

It is a real, native desktop application (never a web-only mockup) adhering to strict Electron process isolation and privacy-by-default rules.

## 2. Important Technical Truth & Explicit Limitations

WebSource Inspector reports only what Chromium legitimately receives and exposes through the DOM and Chrome DevTools Protocol (CDP):

- **Cannot access backend assets**: No server-side source code, private APIs, databases, `.env` secrets, server templates, or unserved files.
- **Live DOM ≠ Original HTML response**: JavaScript frameworks mutate the DOM after initial load. The HTML Inspector explicitly labels and separates **Original Server Response** (when still present in the CDP network buffer) from **Live Rendered DOM**.
- **Minified code ≠ Original source**: Bundled/minified JS and CSS are shown as delivered. Source maps are loaded only when publicly and technically accessible (via `SourceMap` header or `//# sourceMappingURL=`). Missing or blocked source maps are marked unavailable.
- **Uncaptured response bodies**: Cross-origin policies, service workers, disk/memory cache eviction, opaque responses, streaming media, redirects, HTTP 204/304, files exceeding the capture limit, and Chromium's internal network buffer limits can prevent body capture. Uncaptured resources are explicitly flagged—never fabricated.
- **Offline export limitations**: Rewriting local asset references improves offline viewing for captured assets, but dynamic SPA fetches, absolute API calls, protected fonts, and uncaptured third-party assets will not behave like a live website. The Export Manager always reports skipped/failed items in `manifest.json`.
- **Authorized use only**: Users must only inspect sites they own or are authorized to test. The app never disables web security, bypasses CORS, defeats authentication, paywalls, DRM, or access controls.

## 3. Functional Requirements Matrix

| ID | Area | Requirement Summary | Target Phase |
|---|---|---|---|
| FR-01 | Browser Core | Address bar, URL validation, search fallback (configurable engine), Back, Forward, Reload, Stop, Home | Phase 2 |
| FR-02 | Tabs & Window | Multi-tab management (New, Close, Switch, Reorder-ready state), loading progress bar, page title, favicon | Phase 2 |
| FR-03 | Browser UX Extras | Bookmarks, history, downloads list, zoom (`Ctrl++`/`-`/`0`), keyboard shortcuts, context menu, popup handling, safe external links | Phase 2, 8 |
| FR-04 | HTML Inspector | Live DOM tree with expand/collapse, element selection, formatted `outerHTML`, search, copy element, copy full DOM, save HTML, refresh, toggle Live DOM vs Original HTML Response | Phase 3 |
| FR-05 | Live Monitoring | Refresh after navigation and DOM changes, configurable debounce/polling, `MutationObserver` / CDP DOM change notifications, pause/resume, CPU/network guards, zero Node privileges in inspected pages | Phase 3 |
| FR-06 | CSS Inspector | Discover linked `<link rel="stylesheet">`, inline `<style>`, inline `style=""` attributes, accessible CSS response bodies, URL & status, indicate unavailable cross-origin stylesheets, search, copy, download | Phase 4 |
| FR-07 | JS Inspector | Discover external `<script src>` and inline `<script>`, accessible JS bodies, source URLs, search, copy, export, accessible source-map detection & viewing (explicitly labeled minified vs mapped) | Phase 4 |
| FR-08 | Code Viewer | Embedded local Monaco Editor with HTML/CSS/JS syntax highlighting, line numbers, find (`Ctrl+F`), copy, select all, word wrap toggle, theme sync, read-only by default, clear indicator that editing does not modify the remote website | Phase 4 |
| FR-09 | Network Monitor | CDP `Network` domain tracking: requests, redirects, status, method, MIME, resource type, size, timing, initiator, cache status, failures, filtering, search, clear, pause/resume, bounded buffer, default header/body redaction | Phase 5 |
| FR-10 | Resource Manager | Classify images, fonts, stylesheets, scripts, media, other; image previews, metadata & URLs, individual downloads, category downloads, safe filenames, path traversal protection | Phase 6 |
| FR-11 | Export Manager | "Download All" to user-selected folder with `html/`, `css/`, `js/`, `images/`, `fonts/`, `media/`, `other/`, `manifest.json`, collision-free filenames, optional local reference rewriting with uncaptured report, optional ZIP export | Phase 7 |
| FR-12 | Settings & Persistence | Theme, default homepage, search engine, download directory, live refresh interval, max capture size, network retention limit, privacy options (header/body capture opt-in, clear browsing data) | Phase 8 |
| FR-13 | UI/UX & Accessibility | Dark developer-tool theme (plus light/high-contrast option), resizable split panes (browser/inspector), status bar, progress indicators, empty/error states, keyboard navigation, ARIA labels, consistent SVG icons | Phase 2–8 |
| FR-14 | Packaging & QA | Unit tests, local fixture integration tests, Electron desktop smoke test, Windows x64 NSIS installer, app icon, version metadata, startup checks, README, architecture & security docs | Phase 9 |

## 4. Non-Functional Requirements

- **Security**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `webviewTag: false` (migrated to `WebContentsView`). All IPC inputs validated.
- **Memory & Performance**:
  - Default max per-resource capture size: `8 MB` (configurable `1 MB – 50 MB`).
  - Default per-tab total capture memory budget: `64 MB` (LRU/oldest-body eviction when exceeded; metadata retained).
  - Default per-tab network request retention: `1,000` entries (configurable `200 – 5,000`).
  - Live DOM change notifications debounced (default `1,500 ms`, configurable `500 ms – 10,000 ms`, plus manual pause).
  - No background polling when tab is hidden or monitoring is paused.
- **Reliability**: Graceful handling of crashed/hung renderers, destroyed `webContents`, network timeouts, invalid URLs, unsupported schemes (`chrome://`, `devtools://`), read-only/full export disks, and clean debugger detachment on tab close or app quit.
- **Maintainability**: Strict modular separation across `main`, `preload`, `renderer`, `services`, and `shared`; ESLint flat config; Node built-in test runner (`node --test`).
- **Platform Support**: Windows 10/11 x64. Host toolchain requires Node.js `>= 22.12.0` (verified on `v26.12.1`).

## 5. Compatibility with Existing Starter Prototype

An initial minimal prototype currently exists in `websource-inspector/src/` (`main.js`, `preload.js`, `renderer.js`, `index.html`, `styles.css`, using `<webview>` and Electron 35).

- **Phase 1** leaves those starter files untouched so no existing working code is removed prematurely.
- **Phase 2** migrates all existing capabilities (URL navigation, inspector attach, snapshot capture, network capture, resource listing, folder export, external link opening) into the modular `WebContentsView` architecture while removing the insecure `<webview>` tag and single-file coupling.
