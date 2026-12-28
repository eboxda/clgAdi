"use strict";

const IPC_CHANNELS = Object.freeze({
  APP_INFO: "app:info",
  APP_SET_INSPECTOR_VISIBLE: "app:set-inspector-visible",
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
  // Inspector (Phase 3–4)
  INSPECTOR_ATTACH: "inspector:attach",
  INSPECTOR_GET_DOM_TREE: "inspector:get-dom-tree",
  INSPECTOR_GET_LIVE_HTML: "inspector:get-live-html",
  INSPECTOR_GET_ORIGINAL_HTML: "inspector:get-original-html",
  INSPECTOR_GET_NODE_HTML: "inspector:get-node-html",
  INSPECTOR_GET_ASSETS: "inspector:get-assets",
  INSPECTOR_SET_LIVE: "inspector:set-live",
  INSPECTOR_SAVE_TEXT: "inspector:save-text",
  INSPECTOR_GET_SOURCE_MAP: "inspector:get-source-map",
  // Live Element Picker & Live Page Editing
  INSPECTOR_SET_PICK_MODE: "inspector:set-pick-mode",
  INSPECTOR_GET_NODE_DETAILS: "inspector:get-node-details",
  INSPECTOR_HIGHLIGHT_NODE: "inspector:highlight-node",
  INSPECTOR_CLEAR_HIGHLIGHT: "inspector:clear-highlight",
  INSPECTOR_SET_OUTER_HTML: "inspector:set-outer-html",
  INSPECTOR_SET_DOCUMENT_HTML: "inspector:set-document-html",
  INSPECTOR_SET_ATTRIBUTE: "inspector:set-attribute",
  INSPECTOR_REMOVE_ATTRIBUTE: "inspector:remove-attribute",
  INSPECTOR_REMOVE_NODE: "inspector:remove-node",
  INSPECTOR_APPLY_LIVE_CSS: "inspector:apply-live-css",
  // Network & Resources (Phase 5)
  NETWORK_LIST: "network:list",
  NETWORK_DETAIL: "network:detail",
  NETWORK_CLEAR: "network:clear",
  NETWORK_SET_PAUSED: "network:set-paused",
  NETWORK_SET_PRESERVE: "network:set-preserve",
  RESOURCES_LIST: "resources:list",
  RESOURCES_GET_BODY: "resources:get-body",
  // Main -> Renderer push channels
  EVENT_TABS_UPDATED: "tabs:updated",
  EVENT_UI_COMMAND: "ui:command",
  EVENT_NOTICE: "app:notice",
  EVENT_NETWORK_BATCH: "network:batch",
  EVENT_DOM_CHANGED: "inspector:dom-changed",
  EVENT_CDP_DETACHED: "inspector:detached",
  EVENT_NODE_PICKED: "inspector:node-picked"
});

const LIMITS = Object.freeze({
  MAX_TABS: 20,
  MAX_URL_LENGTH: 4096,
  MAX_TITLE_LENGTH: 256,
  MAX_FAVICON_LENGTH: 65536,
  MAX_FILENAME_LENGTH: 120,
  MAX_CLIPBOARD_LENGTH: 4 * 1024 * 1024,
  MIN_ZOOM_FACTOR: 0.25,
  MAX_ZOOM_FACTOR: 5.0,
  DEFAULT_CAPTURE_MAX_BYTES: 8 * 1024 * 1024,
  DEFAULT_TAB_MEMORY_BUDGET_BYTES: 64 * 1024 * 1024,
  DEFAULT_NETWORK_RETENTION: 1000,
  DEFAULT_LIVE_DEBOUNCE_MS: 1500
});

const DEFAULTS = Object.freeze({
  HOME_URL: "https://example.com/",
  SEARCH_ENGINE_TEMPLATE: "https://duckduckgo.com/?q={query}",
  THEME: "dark",
  BROWSER_PARTITION: "persist:wsi-browser"
});

const RESOURCE_CATEGORIES = Object.freeze([
  "html",
  "css",
  "js",
  "images",
  "fonts",
  "media",
  "other"
]);

const ALLOWED_WEB_PROTOCOLS = Object.freeze(["http:", "https:"]);

const WINDOWS_RESERVED_NAMES = Object.freeze(new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"
]));

const SENSITIVE_HEADERS = Object.freeze(new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-csrf-token",
  "x-xsrf-token"
]));

module.exports = {
  IPC_CHANNELS,
  LIMITS,
  DEFAULTS,
  RESOURCE_CATEGORIES,
  ALLOWED_WEB_PROTOCOLS,
  WINDOWS_RESERVED_NAMES,
  SENSITIVE_HEADERS
};
