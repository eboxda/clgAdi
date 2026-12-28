"use strict";

const { WebContentsView, session } = require("electron");
const { DEFAULTS, LIMITS } = require("../shared/constants");
const {
  isPermittedTabUrl,
  normalizeAddressInput,
  assertBounds,
  assertZoomPayload,
  sanitizeTitle,
  sanitizeFaviconUrl
} = require("../shared/validation");
const { hardenBrowserSession } = require("./security-guards");
const { CdpTabSession } = require("../services/cdp-client");

/**
 * Manages isolated WebContentsView browser tabs owned exclusively by the Main process.
 */
class TabManager {
  /**
   * @param {object} options
   * @param {Electron.BrowserWindow} options.window
   * @param {(payload: object) => void} options.onTabsUpdated
   * @param {(notice: { level: string, message: string }) => void} options.onNotice
   * @param {(params: object, tab: object) => void} options.onContextMenu
   */
  constructor({ window, onTabsUpdated, onNotice, onContextMenu, onNetworkUpdate, onDomChanged, onCdpDetached, onNodePicked }) {
    this.window = window;
    this.onTabsUpdated = onTabsUpdated;
    this.onNotice = onNotice;
    this.onContextMenu = onContextMenu;
    this.onNetworkUpdate = onNetworkUpdate;
    this.onDomChanged = onDomChanged;
    this.onCdpDetached = onCdpDetached;
    this.onNodePicked = onNodePicked;

    /** @type {Map<number, { id: number, view: WebContentsView, url: string, title: string, favicon: string, isLoading: boolean, progress: number, canGoBack: boolean, canGoForward: boolean, zoomFactor: number, lastError: string, crashed: boolean }>} */
    this.tabs = new Map();
    this.nextTabId = 1;
    this.activeTabId = null;
    this.viewportBounds = { x: 0, y: 88, width: 800, height: 600 };
    this.viewportVisible = true;
    this.homeUrl = DEFAULTS.HOME_URL;
    this.searchTemplate = DEFAULTS.SEARCH_ENGINE_TEMPLATE;
    this.browserSession = session.fromPartition(DEFAULTS.BROWSER_PARTITION);
    hardenBrowserSession(this.browserSession);
  }

  /**
   * Creates a new isolated tab running in a sandboxed WebContentsView.
   * @param {string} [initialUrl]
   * @param {{ activate?: boolean }} [options]
   */
  createTab(initialUrl = this.homeUrl, { activate = true } = {}) {
    if (this.tabs.size >= LIMITS.MAX_TABS) {
      throw new RangeError(`Maximum of ${LIMITS.MAX_TABS} open tabs reached.`);
    }

    const normalized = normalizeAddressInput(initialUrl, this.searchTemplate);
    const targetUrl = normalized.ok ? normalized.url : "about:blank";
    if (!normalized.ok && this.onNotice) {
      this.onNotice({ level: "warn", message: normalized.error || "Invalid URL." });
    }

    const view = new WebContentsView({
      webPreferences: {
        session: this.browserSession,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
        webviewTag: false,
        // Critical: NEVER inject a preload script into untrusted websites.
        preload: undefined
      }
    });

    const id = this.nextTabId++;
    const cdp = new CdpTabSession({
      tabId: id,
      webContents: view.webContents,
      onNetworkUpdate: payload => this.onNetworkUpdate?.(payload),
      onDomChanged: payload => this.onDomChanged?.(payload),
      onDetached: payload => this.onCdpDetached?.(payload),
      onNodePicked: payload => this.onNodePicked?.(payload)
    });

    const tab = {
      id,
      view,
      cdp,
      url: targetUrl,
      title: "New Tab",
      favicon: "",
      isLoading: false,
      progress: 0,
      canGoBack: false,
      canGoForward: false,
      zoomFactor: 1.0,
      lastError: "",
      crashed: false
    };

    this.tabs.set(id, tab);
    this._bindWebContentsEvents(tab);

    // Attach CDP before loading so initial HTML/CSS/JS responses are captured.
    cdp.attach().catch(() => {
      // Non-fatal: tab browsing continues even if debugger attach fails.
    });

    if (activate || this.activeTabId === null) {
      this.switchTab(id);
    } else {
      this._emitState();
    }

    this._loadUrlInTab(tab, targetUrl);
    return this._serializeTab(tab);
  }

  /**
   * Binds lifecycle, navigation security, popup, favicon, and crash handlers for a tab.
   * @param {object} tab
   */
  _bindWebContentsEvents(tab) {
    const wc = tab.view.webContents;

    const refreshHistoryFlags = () => {
      if (wc.isDestroyed()) return;
      if (wc.navigationHistory && typeof wc.navigationHistory.canGoBack === "function") {
        tab.canGoBack = wc.navigationHistory.canGoBack();
        tab.canGoForward = wc.navigationHistory.canGoForward();
      } else {
        tab.canGoBack = typeof wc.canGoBack === "function" ? wc.canGoBack() : false;
        tab.canGoForward = typeof wc.canGoForward === "function" ? wc.canGoForward() : false;
      }
    };

    wc.on("will-navigate", (event, url) => {
      if (!isPermittedTabUrl(url)) {
        event.preventDefault();
        this.onNotice?.({ level: "warn", message: `Blocked unsafe navigation to ${String(url).slice(0, 80)}.` });
      }
    });

    wc.on("will-redirect", (event, url) => {
      if (!isPermittedTabUrl(url)) {
        event.preventDefault();
        this.onNotice?.({ level: "warn", message: `Blocked unsafe redirect to ${String(url).slice(0, 80)}.` });
      }
    });

    wc.setWindowOpenHandler(({ url }) => {
      if (isPermittedTabUrl(url) && url !== "about:blank") {
        if (this.tabs.size < LIMITS.MAX_TABS) {
          this.createTab(url, { activate: true });
        } else {
          this.onNotice?.({ level: "warn", message: "Popup blocked: maximum open tab limit reached." });
        }
      } else {
        this.onNotice?.({ level: "warn", message: "Blocked popup with unsupported protocol." });
      }
      return { action: "deny" };
    });

    wc.on("did-start-loading", () => {
      tab.isLoading = true;
      tab.progress = 20;
      tab.lastError = "";
      tab.crashed = false;
      refreshHistoryFlags();
      this._emitState();
    });

    wc.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace && tab.cdp) {
        tab.cdp.resetForNavigation();
      }
    });

    wc.on("did-navigate", (_event, url) => {
      tab.url = url;
      tab.progress = 60;
      tab.favicon = "";
      refreshHistoryFlags();
      this._emitState();
    });

    wc.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = url;
      refreshHistoryFlags();
      this._emitState();
    });

    wc.on("did-stop-loading", () => {
      tab.isLoading = false;
      tab.progress = 100;
      tab.url = wc.getURL() || tab.url;
      tab.title = sanitizeTitle(wc.getTitle()) || tab.title;
      refreshHistoryFlags();
      this._emitState();
    });

    wc.on("page-title-updated", (_event, title) => {
      tab.title = sanitizeTitle(title) || "Untitled";
      this._emitState();
    });

    wc.on("page-favicon-updated", (_event, favicons) => {
      if (Array.isArray(favicons) && favicons.length > 0) {
        const safe = favicons.map(sanitizeFaviconUrl).find(Boolean);
        if (safe) {
          tab.favicon = safe;
          this._emitState();
        }
      }
    });

    wc.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return; // -3 = aborted by navigation/stop
      tab.isLoading = false;
      tab.progress = 0;
      tab.lastError = `${errorDescription || "Load failed"} (${errorCode})`;
      if (validatedURL) tab.url = validatedURL;
      this._emitState();
      this.onNotice?.({ level: "error", message: `Failed to load page: ${tab.lastError}` });
    });

    wc.on("render-process-gone", (_event, details) => {
      tab.isLoading = false;
      tab.crashed = true;
      tab.lastError = `Tab renderer stopped (${details.reason || "unknown"}).`;
      this._emitState();
      this.onNotice?.({ level: "error", message: tab.lastError });
    });

    wc.on("context-menu", (_event, params) => {
      this.onContextMenu?.(params, tab);
    });
  }

  /**
   * Loads a validated URL into a tab's WebContentsView.
   * @param {object} tab
   * @param {string} targetUrl
   */
  _loadUrlInTab(tab, targetUrl) {
    if (!tab || tab.view.webContents.isDestroyed()) return;
    if (!isPermittedTabUrl(targetUrl)) {
      throw new TypeError("Only HTTP, HTTPS, and about:blank URLs are permitted.");
    }
    tab.lastError = "";
    tab.crashed = false;
    tab.url = targetUrl;
    tab.progress = 10;
    tab.view.webContents.loadURL(targetUrl).catch(err => {
      if (!err || err.code === "ERR_ABORTED") return;
      tab.isLoading = false;
      tab.progress = 0;
      tab.lastError = err.message || "Navigation failed.";
      this._emitState();
    });
  }

  /**
   * Switches the visible active tab inside the BrowserWindow contentView.
   * @param {number} tabId
   */
  switchTab(tabId) {
    const next = this.tabs.get(tabId);
    if (!next || next.view.webContents.isDestroyed()) {
      throw new Error("Tab not found.");
    }

    if (this.activeTabId !== null && this.activeTabId !== tabId) {
      const prev = this.tabs.get(this.activeTabId);
      if (prev && !this.window.isDestroyed()) {
        try {
          this.window.contentView.removeChildView(prev.view);
        } catch {
          // Ignore if already detached
        }
      }
    }

    this.activeTabId = tabId;
    if (!this.window.isDestroyed()) {
      this.window.contentView.addChildView(next.view);
      this._applyBoundsToActive();
    }
    this._emitState();
    return this.getState();
  }

  /**
   * Closes a tab cleanly and releases its WebContentsView.
   * @param {number} tabId
   */
  closeTab(tabId) {
    const tab = this.tabs.get(tabId);
    if (!tab) return this.getState();

    const ids = Array.from(this.tabs.keys());
    const idx = ids.indexOf(tabId);

    if (!this.window.isDestroyed()) {
      try {
        this.window.contentView.removeChildView(tab.view);
      } catch {
        // Ignore if not currently attached
      }
    }

    this.tabs.delete(tabId);
    try {
      tab.cdp?.destroy();
    } catch {
      // Ignore cleanup race
    }
    try {
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    } catch {
      // Ignore close race on shutdown
    }

    if (this.activeTabId === tabId) {
      this.activeTabId = null;
      const remaining = Array.from(this.tabs.keys());
      if (remaining.length > 0) {
        const nextIdx = Math.min(idx, remaining.length - 1);
        this.switchTab(remaining[nextIdx]);
        return this.getState();
      }
      // Keep at least one tab open for usable browser experience.
      this.createTab(this.homeUrl, { activate: true });
      return this.getState();
    }

    this._emitState();
    return this.getState();
  }

  /**
   * Cycles to the next/previous tab (for Ctrl+Tab / Ctrl+Shift+Tab).
   * @param {1 | -1} delta
   */
  cycleTab(delta = 1) {
    const ids = Array.from(this.tabs.keys());
    if (ids.length <= 1) return;
    const currentIdx = Math.max(0, ids.indexOf(this.activeTabId));
    const nextIdx = (currentIdx + delta + ids.length) % ids.length;
    this.switchTab(ids[nextIdx]);
  }

  /**
   * Navigates the specified tab using URL validation and search fallback.
   * @param {number} tabId
   * @param {string} rawInput
   */
  navigate(tabId, rawInput) {
    const tab = this._requireTab(tabId);
    const result = normalizeAddressInput(rawInput, this.searchTemplate);
    if (!result.ok) {
      throw new TypeError(result.error || "Invalid URL.");
    }
    this._loadUrlInTab(tab, result.url);
    this._emitState();
    return this._serializeTab(tab);
  }

  goBack(tabId) {
    const tab = this._requireTab(tabId);
    const wc = tab.view.webContents;
    if (wc.navigationHistory && wc.navigationHistory.canGoBack()) {
      wc.navigationHistory.goBack();
    } else if (typeof wc.goBack === "function" && wc.canGoBack()) {
      wc.goBack();
    }
    return this._serializeTab(tab);
  }

  goForward(tabId) {
    const tab = this._requireTab(tabId);
    const wc = tab.view.webContents;
    if (wc.navigationHistory && wc.navigationHistory.canGoForward()) {
      wc.navigationHistory.goForward();
    } else if (typeof wc.goForward === "function" && wc.canGoForward()) {
      wc.goForward();
    }
    return this._serializeTab(tab);
  }

  reload(tabId, { ignoreCache = false } = {}) {
    const tab = this._requireTab(tabId);
    if (ignoreCache) {
      tab.view.webContents.reloadIgnoringCache();
    } else {
      tab.view.webContents.reload();
    }
    return this._serializeTab(tab);
  }

  stop(tabId) {
    const tab = this._requireTab(tabId);
    tab.view.webContents.stop();
    tab.isLoading = false;
    tab.progress = 0;
    this._emitState();
    return this._serializeTab(tab);
  }

  goHome(tabId) {
    const tab = this._requireTab(tabId);
    this._loadUrlInTab(tab, this.homeUrl);
    this._emitState();
    return this._serializeTab(tab);
  }

  setZoom(tabId, rawPayload) {
    const tab = this._requireTab(tabId);
    const command = assertZoomPayload(rawPayload);
    const wc = tab.view.webContents;
    const current = wc.getZoomFactor();
    let next = current;

    if (command.action === "in") next = current + 0.1;
    else if (command.action === "out") next = current - 0.1;
    else if (command.action === "reset") next = 1.0;
    else if (command.action === "set") next = command.factor;

    next = Math.round(Math.max(LIMITS.MIN_ZOOM_FACTOR, Math.min(LIMITS.MAX_ZOOM_FACTOR, next)) * 100) / 100;
    wc.setZoomFactor(next);
    tab.zoomFactor = next;
    this._emitState();
    return this._serializeTab(tab);
  }

  setViewportBounds(rawBounds) {
    this.viewportBounds = assertBounds(rawBounds);
    this._applyBoundsToActive();
    return this.viewportBounds;
  }

  setViewportVisible(visible) {
    this.viewportVisible = Boolean(visible);
    this._applyBoundsToActive();
    return this.viewportVisible;
  }

  _applyBoundsToActive() {
    if (this.activeTabId === null) return;
    const tab = this.tabs.get(this.activeTabId);
    if (!tab || tab.view.webContents.isDestroyed()) return;

    const { x, y, width, height } = this.viewportBounds;
    const shouldShow = this.viewportVisible && width > 2 && height > 2;
    tab.view.setVisible(shouldShow);
    if (shouldShow) {
      tab.view.setBounds({ x, y, width, height });
    }
  }

  getCdpSession(tabId) {
    const tab = this._requireTab(tabId);
    return tab.cdp;
  }

  _requireTab(tabId) {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.view.webContents.isDestroyed()) {
      throw new Error("The requested browser tab is no longer available.");
    }
    return tab;
  }

  _serializeTab(tab) {
    return {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      favicon: tab.favicon,
      isLoading: tab.isLoading,
      progress: tab.progress,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      zoomFactor: tab.zoomFactor,
      lastError: tab.lastError,
      crashed: tab.crashed
    };
  }

  getState() {
    return {
      activeTabId: this.activeTabId,
      tabs: Array.from(this.tabs.values()).map(t => this._serializeTab(t))
    };
  }

  _emitState() {
    this.onTabsUpdated?.(this.getState());
  }

  /**
   * Releases all tabs cleanly during application shutdown.
   */
  destroyAll() {
    for (const tab of this.tabs.values()) {
      try {
        tab.cdp?.destroy();
      } catch {
        // Ignore teardown races
      }
      try {
        if (!this.window.isDestroyed()) {
          this.window.contentView.removeChildView(tab.view);
        }
      } catch {
        // Ignore teardown races
      }
      try {
        if (!tab.view.webContents.isDestroyed()) {
          tab.view.webContents.close();
        }
      } catch {
        // Ignore teardown races
      }
    }
    this.tabs.clear();
    this.activeTabId = null;
  }
}

module.exports = { TabManager };
