import { createCodeViewer } from "./code-viewer.js";

/**
 * HTML / Live DOM Inspector with:
 * - Toggle between Live Rendered DOM and Original Server HTML Response
 * - Collapsible DOM tree with element selection & outerHTML preview
 * - Search filter
 * - Live monitoring toggle (CDP DOM mutations) + change counter
 * - Copy Element, Copy Full HTML, Save HTML, Refresh
 */
export function createHtmlInspector({ api, onNotice, getActiveTabId }) {
  const container = document.createElement("div");
  container.className = "tool-view";

  const controls = document.createElement("div");
  controls.className = "tool-toolbar";

  const modeLiveBtn = document.createElement("button");
  modeLiveBtn.type = "button";
  modeLiveBtn.className = "btn-mini active";
  modeLiveBtn.textContent = "Live DOM";

  const modeOrigBtn = document.createElement("button");
  modeOrigBtn.type = "button";
  modeOrigBtn.className = "btn-mini";
  modeOrigBtn.textContent = "Original Response";

  const modeTreeBtn = document.createElement("button");
  modeTreeBtn.type = "button";
  modeTreeBtn.className = "btn-mini";
  modeTreeBtn.textContent = "DOM Tree";

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "tool-search";
  searchInput.placeholder = "Filter DOM nodes...";
  searchInput.setAttribute("aria-label", "Filter DOM nodes");
  searchInput.hidden = true;

  const liveToggleBtn = document.createElement("button");
  liveToggleBtn.type = "button";
  liveToggleBtn.className = "btn-mini active";
  liveToggleBtn.textContent = "Live: ON";

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "btn-mini";
  refreshBtn.textContent = "Refresh";

  const copyElBtn = document.createElement("button");
  copyElBtn.type = "button";
  copyElBtn.className = "btn-mini";
  copyElBtn.textContent = "Copy Element";
  copyElBtn.hidden = true;

  const metaBadge = document.createElement("span");
  metaBadge.className = "tool-meta";
  metaBadge.textContent = "0 DOM updates";

  controls.append(modeLiveBtn, modeOrigBtn, modeTreeBtn, searchInput, liveToggleBtn, refreshBtn, copyElBtn, metaBadge);

  const banner = document.createElement("div");
  banner.className = "tool-banner";
  banner.textContent = "Live Rendered DOM shows current post-JavaScript markup — not necessarily the original server HTML response.";

  const splitArea = document.createElement("div");
  splitArea.className = "tool-split";

  const treePane = document.createElement("div");
  treePane.className = "dom-tree-pane";
  treePane.hidden = true;

  const codeHost = document.createElement("div");
  codeHost.className = "tool-code-host";

  splitArea.append(treePane, codeHost);
  container.append(controls, banner, splitArea);

  const codeViewer = createCodeViewer(codeHost, {
    onCopy: async text => {
      if (!text) return;
      try {
        await api.browser.copyText(text);
        onNotice("info", "Copied HTML to clipboard.");
      } catch (err) {
        onNotice("error", err.message);
      }
    },
    onSave: async (content, filename) => {
      if (!content) return;
      try {
        const res = await api.inspector.saveText({ content, filename });
        if (!res.canceled) onNotice("info", `Saved to ${res.filePath}`);
      } catch (err) {
        onNotice("error", err.message);
      }
    }
  });

  let mode = "live"; // "live" | "original" | "tree"
  let liveEnabled = true;
  let lastTree = null;
  let selectedNodeHtml = "";
  let selectedNodeId = null;

  function updateModeButtons() {
    modeLiveBtn.classList.toggle("active", mode === "live");
    modeOrigBtn.classList.toggle("active", mode === "original");
    modeTreeBtn.classList.toggle("active", mode === "tree");
    treePane.hidden = mode !== "tree";
    searchInput.hidden = mode !== "tree";
    copyElBtn.hidden = mode !== "tree";
    codeViewer.relayout();
  }

  async function refresh() {
    const tabId = getActiveTabId();
    if (!tabId) return;

    updateModeButtons();
    try {
      if (mode === "live") {
        const data = await api.inspector.getLiveHtml(tabId);
        banner.textContent = "Live Rendered DOM (current document after JS execution — not guaranteed to match raw server response).";
        codeViewer.setValue({
          text: data.html || "<!-- Empty document -->",
          language: "html",
          label: `Live DOM · ${data.url || "about:blank"}`,
          filename: "live-dom.html",
          badge: "LIVE DOM · READ-ONLY"
        });
      } else if (mode === "original") {
        const data = await api.inspector.getOriginalHtml(tabId);
        banner.textContent = data.available
          ? `Original Server Response (HTTP ${data.status ?? "—"}, ${data.mimeType || "text/html"}) captured from CDP Network.`
          : data.note;
        codeViewer.setValue({
          text: data.available ? data.html : `<!-- ${data.note} -->`,
          language: "html",
          label: `Original Response · ${data.url || "about:blank"}`,
          filename: "original-response.html",
          badge: data.available ? "SERVER HTML · READ-ONLY" : "UNAVAILABLE"
        });
      } else {
        banner.textContent = "Interactive Live DOM Tree — click any element to inspect or copy its outerHTML.";
        lastTree = await api.inspector.getDomTree(tabId, 10);
        renderDomTree(lastTree, searchInput.value);
      }
    } catch (err) {
      onNotice("error", `HTML inspection failed: ${err.message}`);
    }
  }

  function nodeMatchesFilter(node, query) {
    if (!query) return true;
    const tag = String(node.localName || node.nodeName || "").toLowerCase();
    const attrs = (node.attributes || []).map(a => `${a.name}=${a.value}`).join(" ").toLowerCase();
    const text = String(node.nodeValue || "").toLowerCase();
    if (tag.includes(query) || attrs.includes(query) || text.includes(query)) return true;
    return (node.children || []).some(child => nodeMatchesFilter(child, query));
  }

  function renderDomTree(rootNode, filterText = "") {
    treePane.textContent = "";
    if (!rootNode) {
      const empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent = "No DOM tree available. Navigate to an HTTP/HTTPS page and click Refresh.";
      treePane.appendChild(empty);
      return;
    }

    const query = String(filterText || "").trim().toLowerCase();

    function buildEl(node, depth) {
      if (!node || !nodeMatchesFilter(node, query)) return null;

      const wrapper = document.createElement("div");
      wrapper.className = "dom-node";

      const row = document.createElement("div");
      row.className = node.nodeId === selectedNodeId ? "dom-row selected" : "dom-row";
      row.style.paddingLeft = `${8 + Math.min(depth, 14) * 14}px`;

      const hasChildren = Array.isArray(node.children) && node.children.length > 0;
      let expanded = depth < 3 || Boolean(query);

      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "dom-toggle";
      toggle.textContent = hasChildren ? (expanded ? "▾" : "▸") : " ";
      toggle.disabled = !hasChildren;

      const label = document.createElement("span");
      label.className = "dom-label";

      if (node.nodeType === 3) {
        const txt = document.createElement("span");
        txt.className = "dom-text";
        txt.textContent = `"${node.nodeValue.trim().slice(0, 120)}"`;
        label.appendChild(txt);
      } else if (node.nodeType === 8) {
        const cmt = document.createElement("span");
        cmt.className = "dom-comment";
        cmt.textContent = `<!-- ${node.nodeValue.slice(0, 80)} -->`;
        label.appendChild(cmt);
      } else {
        const tag = document.createElement("span");
        tag.className = "dom-tag";
        tag.textContent = `<${node.localName || node.nodeName.toLowerCase()}`;
        label.appendChild(tag);

        for (const attr of (node.attributes || []).slice(0, 6)) {
          const attrSpan = document.createElement("span");
          attrSpan.className = "dom-attr";
          attrSpan.textContent = ` ${attr.name}=`;
          const valSpan = document.createElement("span");
          valSpan.className = "dom-attr-val";
          valSpan.textContent = `"${String(attr.value).slice(0, 40)}"`;
          label.append(attrSpan, valSpan);
        }

        const close = document.createElement("span");
        close.className = "dom-tag";
        close.textContent = ">";
        label.appendChild(close);
      }

      row.append(toggle, label);
      wrapper.appendChild(row);

      const childBox = document.createElement("div");
      childBox.className = "dom-children";
      childBox.hidden = !expanded;

      if (hasChildren) {
        for (const child of node.children) {
          const el = buildEl(child, depth + 1);
          if (el) childBox.appendChild(el);
        }
        wrapper.appendChild(childBox);

        toggle.addEventListener("click", event => {
          event.stopPropagation();
          expanded = !expanded;
          toggle.textContent = expanded ? "▾" : "▸";
          childBox.hidden = !expanded;
        });
      }

      row.addEventListener("click", async () => {
        selectedNodeId = node.nodeId;
        for (const prev of treePane.querySelectorAll(".dom-row.selected")) {
          prev.classList.remove("selected");
        }
        row.classList.add("selected");
        const tabId = getActiveTabId();
        if (!tabId) return;
        try {
          selectedNodeHtml = await api.inspector.getNodeHtml(tabId, node.nodeId);
          codeViewer.setValue({
            text: selectedNodeHtml,
            language: "html",
            label: `Element outerHTML · <${node.localName || node.nodeName.toLowerCase()}>`,
            filename: "element.html",
            badge: "ELEMENT · READ-ONLY"
          });
        } catch (err) {
          onNotice("error", `Failed to read element HTML: ${err.message}`);
        }
      });

      return wrapper;
    }

    const rootEl = buildEl(rootNode, 0);
    if (rootEl) treePane.appendChild(rootEl);
  }

  modeLiveBtn.addEventListener("click", () => { mode = "live"; refresh(); });
  modeOrigBtn.addEventListener("click", () => { mode = "original"; refresh(); });
  modeTreeBtn.addEventListener("click", () => { mode = "tree"; refresh(); });
  refreshBtn.addEventListener("click", refresh);
  searchInput.addEventListener("input", () => renderDomTree(lastTree, searchInput.value));

  liveToggleBtn.addEventListener("click", async () => {
    liveEnabled = !liveEnabled;
    liveToggleBtn.classList.toggle("active", liveEnabled);
    liveToggleBtn.textContent = liveEnabled ? "Live: ON" : "Live: PAUSED";
    const tabId = getActiveTabId();
    if (tabId) {
      await api.inspector.setLive(tabId, { enabled: liveEnabled }).catch(() => {});
    }
  });

  copyElBtn.addEventListener("click", async () => {
    if (!selectedNodeHtml) {
      onNotice("warn", "Select a DOM node first.");
      return;
    }
    try {
      await api.browser.copyText(selectedNodeHtml);
      onNotice("info", "Copied selected element outerHTML.");
    } catch (err) {
      onNotice("error", err.message);
    }
  });

  function onDomChanged(changeCount) {
    metaBadge.textContent = `${changeCount} DOM updates`;
    if (liveEnabled && container.isConnected && !container.hidden) {
      refresh();
    }
  }

  return {
    element: container,
    refresh,
    onDomChanged,
    relayout: () => codeViewer.relayout()
  };
}
