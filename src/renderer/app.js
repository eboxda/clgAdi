import { store } from "./state/store.js";
import { createTabBar } from "./components/tab-bar.js";
import { createToolbar } from "./components/toolbar.js";
import { createSplitPane } from "./components/split-pane.js";
import { createStatusBar } from "./components/status-bar.js";

const INSPECTOR_TABS = [
  { id: "overview", label: "Overview", phase: "Phase 2" },
  { id: "html", label: "HTML", phase: "Phase 3" },
  { id: "css", label: "CSS", phase: "Phase 4" },
  { id: "js", label: "JS", phase: "Phase 4" },
  { id: "network", label: "Network", phase: "Phase 5" },
  { id: "resources", label: "Resources", phase: "Phase 6" },
  { id: "export", label: "Export", phase: "Phase 7" }
];

const PHASE_DETAILS = {
  html: "Phase 3 adds the CDP-backed live DOM tree inspector, Original Server Response vs Live Rendered DOM toggle, search, copy element/full DOM, HTML export, and isolated-world MutationObserver live monitoring.",
  css: "Phase 4 adds linked stylesheet discovery, inline <style> blocks, inline style attributes, unavailable cross-origin indicators, and the local Monaco Editor code viewer.",
  js: "Phase 4 adds external/inline script inspection, search, copy/export, accessible source-map loading (honestly distinguishing minified code from mapped source), and Monaco Editor.",
  network: "Phase 5 adds the CDP Network Monitor tracking requests, redirects, status codes, MIME types, sizes, timings, initiator, cache status, failures, bounded ring buffers, and privacy-by-default header redaction.",
  resources: "Phase 6 adds categorized asset management (images, fonts, CSS, JS, media, other), image previews, metadata, and safe individual/category downloads.",
  export: "Phase 7 adds Download All export with collision-free safe filenames, manifest.json, optional offline reference rewriting with uncaptured-item reporting, and streaming ZIP export."
};

const api = window.wsi;

const tabBarEl = document.getElementById("tab-bar");
const toolbarEl = document.getElementById("toolbar");
const progressBarEl = document.getElementById("progress-bar");
const workspaceEl = document.getElementById("workspace");
const viewportSlotEl = document.getElementById("viewport-slot");
const splitResizerEl = document.getElementById("split-resizer");
const inspectorPaneEl = document.getElementById("inspector-pane");
const inspectorTabsEl = document.getElementById("inspector-tabs");
const inspectorBodyEl = document.getElementById("inspector-body");
const statusBarEl = document.getElementById("status-bar");
const noticeBarEl = document.getElementById("notice-bar");
const noticeTextEl = document.getElementById("notice-text");
const noticeDismissEl = document.getElementById("notice-dismiss");
const aboutModalEl = document.getElementById("about-modal");
const aboutBodyEl = document.getElementById("about-body");
const aboutCloseEl = document.getElementById("about-close");
const aboutOkEl = document.getElementById("about-ok");

let noticeTimer = 0;

function showNotice(level, message) {
  noticeBarEl.className = `notice-bar ${level || "info"}`;
  noticeTextEl.textContent = String(message || "");
  noticeBarEl.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    noticeBarEl.hidden = true;
  }, 6000);
  splitPane.scheduleBoundsSync();
}

noticeDismissEl.addEventListener("click", () => {
  noticeBarEl.hidden = true;
  splitPane.scheduleBoundsSync();
});

async function runAction(fn) {
  try {
    return await fn();
  } catch (err) {
    showNotice("error", err && err.message ? err.message : "Operation failed.");
    return null;
  }
}

function getActiveTabId() {
  return store.getState().activeTabId;
}

const tabBar = createTabBar(tabBarEl, {
  onSelect: id => runAction(() => api.tabs.switch(id)),
  onClose: id => runAction(() => api.tabs.close(id)),
  onCreate: () => runAction(() => api.tabs.create("about:blank"))
});

const toolbar = createToolbar(toolbarEl, {
  onBack: () => {
    const id = getActiveTabId();
    if (id) runAction(() => api.tabs.back(id));
  },
  onForward: () => {
    const id = getActiveTabId();
    if (id) runAction(() => api.tabs.forward(id));
  },
  onReloadOrStop: () => {
    const tab = store.getActiveTab();
    if (!tab) return;
    if (tab.isLoading) runAction(() => api.tabs.stop(tab.id));
    else runAction(() => api.tabs.reload(tab.id));
  },
  onHome: () => {
    const id = getActiveTabId();
    if (id) runAction(() => api.tabs.home(id));
  },
  onNavigate: input => {
    const id = getActiveTabId();
    if (id) runAction(() => api.tabs.navigate(id, input));
  },
  onZoom: action => {
    const id = getActiveTabId();
    if (id) runAction(() => api.tabs.zoom(id, action));
  },
  onOpenExternal: () => {
    const tab = store.getActiveTab();
    if (tab && tab.url) runAction(() => api.browser.openExternal(tab.url));
  },
  onToggleDock: () => {
    const next = store.getState().dockMode === "right" ? "bottom" : "right";
    store.setState({ dockMode: next });
  },
  onToggleInspector: () => {
    store.setState({ inspectorVisible: !store.getState().inspectorVisible });
  }
});

const splitPane = createSplitPane({
  workspaceEl,
  viewportSlotEl,
  inspectorEl: inspectorPaneEl,
  resizerEl: splitResizerEl,
  onBoundsChange: bounds => {
    api.layout.setViewportBounds(bounds).catch(() => {});
  }
});

const statusBar = createStatusBar(statusBarEl);

function renderInspector(state) {
  inspectorTabsEl.textContent = "";
  for (const def of INSPECTOR_TABS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = def.id === state.activeInspectorTab ? "inspector-tab active" : "inspector-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(def.id === state.activeInspectorTab));
    btn.textContent = def.label;
    btn.addEventListener("click", () => {
      store.setState({ activeInspectorTab: def.id });
    });
    inspectorTabsEl.appendChild(btn);
  }

  inspectorBodyEl.textContent = "";
  const activeTab = state.tabs.find(tab => tab.id === state.activeTabId) || null;
  const currentTool = INSPECTOR_TABS.find(t => t.id === state.activeInspectorTab) || INSPECTOR_TABS[0];

  if (currentTool.id === "overview") {
    const card = document.createElement("div");
    card.className = "panel-card";

    const header = document.createElement("div");
    header.className = "panel-card-header";
    const title = document.createElement("h3");
    title.className = "panel-card-title";
    title.textContent = "Active Tab Session";
    const badge = document.createElement("span");
    badge.className = "phase-badge ready";
    badge.textContent = "Isolated View Active";
    header.append(title, badge);

    const grid = document.createElement("div");
    grid.className = "meta-grid";
    const rows = [
      ["Tab ID", activeTab ? String(activeTab.id) : "—"],
      ["Title", activeTab ? (activeTab.title || "New Tab") : "—"],
      ["URL", activeTab ? (activeTab.url || "about:blank") : "—"],
      ["Zoom", activeTab ? `${Math.round((activeTab.zoomFactor || 1) * 100)}%` : "—"],
      ["State", activeTab ? (activeTab.crashed ? "Crashed" : activeTab.isLoading ? "Loading" : "Ready") : "—"]
    ];
    if (activeTab && activeTab.lastError) {
      rows.push(["Last Error", activeTab.lastError]);
    }

    for (const [k, v] of rows) {
      const keyEl = document.createElement("div");
      keyEl.className = "meta-key";
      keyEl.textContent = k;
      const valEl = document.createElement("div");
      valEl.className = k === "Last Error" ? "meta-value error-text" : "meta-value";
      valEl.textContent = v;
      grid.append(keyEl, valEl);
    }

    const actions = document.createElement("div");
    actions.className = "btn-row";

    const copyUrlBtn = document.createElement("button");
    copyUrlBtn.type = "button";
    copyUrlBtn.className = "btn-secondary";
    copyUrlBtn.textContent = "Copy URL";
    copyUrlBtn.disabled = !activeTab || !activeTab.url;
    copyUrlBtn.addEventListener("click", async () => {
      if (!activeTab) return;
      const ok = await runAction(() => api.browser.copyText(activeTab.url));
      if (ok) showNotice("info", "Copied tab URL to clipboard.");
    });

    const loadExampleBtn = document.createElement("button");
    loadExampleBtn.type = "button";
    loadExampleBtn.className = "btn-secondary";
    loadExampleBtn.textContent = "Load example.com";
    loadExampleBtn.disabled = !activeTab;
    loadExampleBtn.addEventListener("click", () => {
      if (activeTab) runAction(() => api.tabs.navigate(activeTab.id, "https://example.com/"));
    });

    actions.append(copyUrlBtn, loadExampleBtn);
    card.append(header, grid, actions);

    const securityCard = document.createElement("div");
    securityCard.className = "panel-card";
    const secTitle = document.createElement("h3");
    secTitle.className = "panel-card-title";
    secTitle.textContent = "Security & Technical Truth";
    const secDesc = document.createElement("p");
    secDesc.className = "panel-description";
    secDesc.textContent = "Every website tab runs in a sandboxed WebContentsView with contextIsolation enabled, nodeIntegration disabled, webSecurity enabled, and zero preload scripts. WebSource Inspector only observes client-side resources delivered to Chromium—never backend code, private databases, or bypassed access controls.";
    securityCard.append(secTitle, secDesc);

    inspectorBodyEl.append(card, securityCard);
    return;
  }

  const card = document.createElement("div");
  card.className = "panel-card";
  const header = document.createElement("div");
  header.className = "panel-card-header";
  const title = document.createElement("h3");
  title.className = "panel-card-title";
  title.textContent = `${currentTool.label} Inspector`;
  const badge = document.createElement("span");
  badge.className = "phase-badge";
  badge.textContent = currentTool.phase;
  header.append(title, badge);

  const desc = document.createElement("p");
  desc.className = "panel-description";
  desc.textContent = PHASE_DETAILS[currentTool.id] || "";

  card.append(header, desc);
  inspectorBodyEl.appendChild(card);
}

function renderProgress(state) {
  const activeTab = state.tabs.find(tab => tab.id === state.activeTabId) || null;
  if (activeTab && activeTab.isLoading) {
    progressBarEl.classList.add("visible");
    progressBarEl.style.width = `${Math.max(15, Math.min(95, activeTab.progress || 20))}%`;
  } else {
    progressBarEl.style.width = "100%";
    progressBarEl.classList.remove("visible");
    setTimeout(() => {
      if (!store.getActiveTab()?.isLoading) progressBarEl.style.width = "0%";
    }, 220);
  }
}

async function openAboutModal() {
  const info = store.getState().appInfo || await runAction(() => api.app.getInfo());
  aboutBodyEl.textContent = "";

  const p = document.createElement("p");
  p.className = "panel-description";
  p.textContent = "Standalone Chromium desktop browser for inspecting, monitoring, copying, and safely exporting client-side web resources.";
  aboutBodyEl.appendChild(p);

  if (info) {
    const grid = document.createElement("div");
    grid.className = "meta-grid";
    for (const [k, v] of [
      ["Version", info.version],
      ["Electron", info.electron],
      ["Chromium", info.chrome],
      ["Node.js", info.node],
      ["Platform", `${info.platform} (${info.arch})`]
    ]) {
      const kEl = document.createElement("div");
      kEl.className = "meta-key";
      kEl.textContent = k;
      const vEl = document.createElement("div");
      vEl.className = "meta-value";
      vEl.textContent = String(v);
      grid.append(kEl, vEl);
    }
    aboutBodyEl.appendChild(grid);
  }

  aboutModalEl.hidden = false;
  await api.layout.setViewportVisible(false).catch(() => {});
  aboutOkEl.focus();
}

async function closeAboutModal() {
  aboutModalEl.hidden = true;
  await api.layout.setViewportVisible(true).catch(() => {});
  splitPane.scheduleBoundsSync();
}

aboutCloseEl.addEventListener("click", closeAboutModal);
aboutOkEl.addEventListener("click", closeAboutModal);
aboutModalEl.addEventListener("click", event => {
  if (event.target === aboutModalEl) closeAboutModal();
});
window.addEventListener("keydown", event => {
  if (event.key === "Escape" && !aboutModalEl.hidden) {
    closeAboutModal();
  }
});

store.subscribe(state => {
  tabBar.render(state);
  toolbar.render(state);
  renderProgress(state);
  splitPane.render(state);
  renderInspector(state);
  statusBar.render(state);
});

api.events.onTabsUpdated(tabState => {
  store.setState({
    activeTabId: tabState.activeTabId,
    tabs: tabState.tabs
  });
});

api.events.onNotice(notice => {
  if (notice && notice.message) {
    showNotice(notice.level || "info", notice.message);
  }
});

api.events.onUiCommand(payload => {
  const command = payload && payload.command;
  if (command === "focus-address") toolbar.focusAddressBar();
  else if (command === "toggle-inspector") store.setState({ inspectorVisible: !store.getState().inspectorVisible });
  else if (command === "open-inspector") store.setState({ inspectorVisible: true });
  else if (command === "toggle-dock") store.setState({ dockMode: store.getState().dockMode === "right" ? "bottom" : "right" });
  else if (command === "show-about") openAboutModal();
});

async function bootstrap() {
  splitPane.applyLayout();
  const [info, tabState] = await Promise.all([
    api.app.getInfo().catch(() => null),
    api.tabs.list().catch(() => ({ activeTabId: null, tabs: [] }))
  ]);
  store.setState({
    appInfo: info,
    activeTabId: tabState.activeTabId,
    tabs: tabState.tabs
  });
  splitPane.scheduleBoundsSync();
}

bootstrap();
