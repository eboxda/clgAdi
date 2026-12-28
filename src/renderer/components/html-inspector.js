import { createCodeViewer } from "./code-viewer.js";

/**
 * HTML / Live DOM Inspector + Element Picker + Live Page Editor:
 * - Pick Element mode (click directly on the web page to inspect it, Ctrl+Shift+C)
 * - Selected Element view:
 *   - HTML (Live Edit): edit outerHTML and apply immediately via DOM.setOuterHTML
 *   - CSS & Rules (Live Edit): view matched CSS rules + edit live inline style & page CSS override
 *   - Attributes: add, edit, remove HTML attributes live
 *   - Computed: searchable computed CSS values
 *   - Related: links/images/scripts referenced by the clicked element
 * - Live DOM / Original Server Response / Interactive DOM Tree modes
 * - Clearly distinguishes local in-memory live edits from remote server files.
 */
export function createHtmlInspector({ api, onNotice, getActiveTabId, onPickStateChange }) {
  const container = document.createElement("div");
  container.className = "tool-view";

  const controls = document.createElement("div");
  controls.className = "tool-toolbar";

  const pickBtn = document.createElement("button");
  pickBtn.type = "button";
  pickBtn.className = "btn-mini btn-pick";
  pickBtn.textContent = "Pick Element";
  pickBtn.title = "Click any element on the page to inspect & edit it (Ctrl+Shift+C)";

  const modeSelectedBtn = document.createElement("button");
  modeSelectedBtn.type = "button";
  modeSelectedBtn.className = "btn-mini";
  modeSelectedBtn.textContent = "Selected";

  const modeLiveBtn = document.createElement("button");
  modeLiveBtn.type = "button";
  modeLiveBtn.className = "btn-mini active";
  modeLiveBtn.textContent = "Live DOM";

  const modeOrigBtn = document.createElement("button");
  modeOrigBtn.type = "button";
  modeOrigBtn.className = "btn-mini";
  modeOrigBtn.textContent = "Original";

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

  const metaBadge = document.createElement("span");
  metaBadge.className = "tool-meta";
  metaBadge.textContent = "0 updates";

  controls.append(pickBtn, modeSelectedBtn, modeLiveBtn, modeOrigBtn, modeTreeBtn, searchInput, liveToggleBtn, refreshBtn, metaBadge);

  const banner = document.createElement("div");
  banner.className = "tool-banner";
  banner.textContent = "Click 'Pick Element' (Ctrl+Shift+C), then click anywhere on the website to view and edit its HTML/CSS live.";

  // Selected Element Panel
  const selectedPane = document.createElement("div");
  selectedPane.className = "selected-pane";
  selectedPane.hidden = true;

  const selHeader = document.createElement("div");
  selHeader.className = "selected-header";
  const selTitle = document.createElement("div");
  selTitle.className = "selected-selector";
  selTitle.textContent = "No element selected";
  const selSize = document.createElement("span");
  selSize.className = "status-chip info";
  selSize.textContent = "—";
  const selActions = document.createElement("div");
  selActions.className = "selected-actions";

  const hlBtn = makeMiniBtn("Highlight", async () => {
    const tabId = getActiveTabId();
    if (!tabId || !selectedDetails) return;
    await api.inspector.highlightNode(tabId, selectedDetails.nodeId).catch(err => onNotice("error", err.message));
  });
  const copySelBtn = makeMiniBtn("Copy Selector", async () => {
    if (!selectedDetails) return;
    await api.browser.copyText(selectedDetails.selector).then(() => onNotice("info", "Copied selector."));
  });
  const deleteBtn = makeMiniBtn("Delete", async () => {
    const tabId = getActiveTabId();
    if (!tabId || !selectedDetails) return;
    try {
      await api.inspector.removeNode(tabId, selectedDetails.nodeId);
      onNotice("info", `Removed <${selectedDetails.tagName}> from live page (reload to revert).`);
      selectedDetails = null;
      selectedNodeId = null;
      renderSelectedEmpty();
      if (lastTree) {
        lastTree = await api.inspector.getDomTree(tabId, 10);
      }
    } catch (err) {
      onNotice("error", `Delete failed: ${err.message}`);
    }
  });
  deleteBtn.classList.add("btn-danger-mini");
  const revertBtn = makeMiniBtn("Revert Page", async () => {
    const tabId = getActiveTabId();
    if (!tabId) return;
    await api.tabs.reload(tabId);
    onNotice("info", "Reloading original page to revert live preview edits.");
  });

  selActions.append(hlBtn, copySelBtn, deleteBtn, revertBtn);
  selHeader.append(selTitle, selSize, selActions);

  const subTabs = document.createElement("div");
  subTabs.className = "sub-tabs";
  const subDefs = [
    { id: "html", label: "HTML (Edit Live)" },
    { id: "css", label: "CSS & Rules (Edit Live)" },
    { id: "attrs", label: "Attributes" },
    { id: "computed", label: "Computed" },
    { id: "related", label: "Related URLs" }
  ];
  const subButtons = new Map();
  for (const def of subDefs) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sub-tab";
    b.textContent = def.label;
    b.addEventListener("click", () => {
      selectedSubTab = def.id;
      renderSelectedView();
    });
    subButtons.set(def.id, b);
    subTabs.appendChild(b);
  }

  const subBody = document.createElement("div");
  subBody.className = "sub-body";

  // Sub-view: Editable HTML for selected element
  const selHtmlWrap = document.createElement("div");
  selHtmlWrap.className = "tool-code-host";
  const selHtmlEditor = createCodeViewer(selHtmlWrap, {
    allowEdit: true,
    applyLabel: "Apply HTML Live",
    onApply: async html => {
      const tabId = getActiveTabId();
      if (!tabId || !selectedDetails) return;
      try {
        await api.inspector.setOuterHtml(tabId, selectedDetails.nodeId, html);
        onNotice("info", "Applied HTML edit live on the page (in-memory only; reload reverts).");
        // Refresh tree since setOuterHTML replaces the nodeId
        lastTree = await api.inspector.getDomTree(tabId, 10);
      } catch (err) {
        onNotice("error", `Live HTML edit failed: ${err.message}`);
      }
    },
    onCopy: async text => {
      await api.browser.copyText(text).then(() => onNotice("info", "Copied element HTML."));
    },
    onSave: async (content, filename) => {
      const res = await api.inspector.saveText({ content, filename });
      if (!res.canceled) onNotice("info", `Saved to ${res.filePath}`);
    }
  });

  // Sub-view: CSS (inline style + matched rules + live CSS override editor)
  const selCssWrap = document.createElement("div");
  selCssWrap.className = "sel-css-wrap";

  const inlineStyleRow = document.createElement("div");
  inlineStyleRow.className = "inline-style-editor";
  const inlineLabel = document.createElement("label");
  inlineLabel.className = "inline-style-label";
  inlineLabel.textContent = "Inline style=\"...\":";
  const inlineInput = document.createElement("input");
  inlineInput.type = "text";
  inlineInput.className = "tool-search";
  inlineInput.placeholder = "e.g. color: #ff5555; font-size: 24px;";
  const inlineApplyBtn = makeMiniBtn("Apply Inline", async () => {
    const tabId = getActiveTabId();
    if (!tabId || !selectedDetails) return;
    try {
      const updated = await api.inspector.setAttribute(tabId, selectedDetails.nodeId, "style", inlineInput.value);
      selectedDetails = updated;
      onNotice("info", "Updated inline style live on the page.");
      renderSelectedView();
    } catch (err) {
      onNotice("error", `Inline style update failed: ${err.message}`);
    }
  });
  inlineApplyBtn.classList.add("btn-apply");
  inlineStyleRow.append(inlineLabel, inlineInput, inlineApplyBtn);

  const matchedRulesBox = document.createElement("div");
  matchedRulesBox.className = "matched-rules-box";

  const cssOverrideHost = document.createElement("div");
  cssOverrideHost.className = "css-override-host";
  let liveCssBuffer = "/* Add live CSS rules here (in-memory only; click Apply CSS Live) */\n";
  const cssOverrideEditor = createCodeViewer(cssOverrideHost, {
    allowEdit: true,
    applyLabel: "Apply CSS Live",
    onApply: async css => {
      liveCssBuffer = css;
      const tabId = getActiveTabId();
      if (!tabId) return;
      try {
        await api.inspector.applyLiveCss(tabId, css);
        onNotice("info", "Live CSS override applied to current page.");
      } catch (err) {
        onNotice("error", `Live CSS apply failed: ${err.message}`);
      }
    },
    onCopy: async text => {
      await api.browser.copyText(text).then(() => onNotice("info", "Copied CSS."));
    },
    onSave: async (content, filename) => {
      const res = await api.inspector.saveText({ content, filename });
      if (!res.canceled) onNotice("info", `Saved to ${res.filePath}`);
    }
  });

  selCssWrap.append(inlineStyleRow, matchedRulesBox, cssOverrideHost);

  // Sub-view: Attributes live editor
  const selAttrsWrap = document.createElement("div");
  selAttrsWrap.className = "sel-scroll-pane";

  // Sub-view: Computed CSS styles
  const selComputedWrap = document.createElement("div");
  selComputedWrap.className = "sel-scroll-pane";

  // Sub-view: Related URLs
  const selRelatedWrap = document.createElement("div");
  selRelatedWrap.className = "sel-scroll-pane";

  subBody.append(selHtmlWrap, selCssWrap, selAttrsWrap, selComputedWrap, selRelatedWrap);
  selectedPane.append(selHeader, subTabs, subBody);

  // Standard DOM / Live / Original split view
  const splitArea = document.createElement("div");
  splitArea.className = "tool-split";

  const treePane = document.createElement("div");
  treePane.className = "dom-tree-pane";
  treePane.hidden = true;

  const codeHost = document.createElement("div");
  codeHost.className = "tool-code-host";

  splitArea.append(treePane, codeHost);
  container.append(controls, banner, selectedPane, splitArea);

  const codeViewer = createCodeViewer(codeHost, {
    allowEdit: true,
    applyLabel: "Apply Page HTML",
    onApply: async html => {
      const tabId = getActiveTabId();
      if (!tabId) return;
      try {
        if (mode === "tree" && selectedNodeId) {
          await api.inspector.setOuterHtml(tabId, selectedNodeId, html);
          onNotice("info", "Applied element HTML live on the page (in-memory only; reload reverts).");
        } else {
          await api.inspector.setDocumentHtml(tabId, html);
          onNotice("info", "Applied full page HTML live (in-memory only; reload reverts).");
        }
      } catch (err) {
        onNotice("error", `Live HTML apply failed: ${err.message}`);
      }
    },
    onCopy: async text => {
      if (!text) return;
      await api.browser.copyText(text).then(() => onNotice("info", "Copied HTML to clipboard."));
    },
    onSave: async (content, filename) => {
      if (!content) return;
      const res = await api.inspector.saveText({ content, filename });
      if (!res.canceled) onNotice("info", `Saved to ${res.filePath}`);
    }
  });

  let mode = "live"; // "selected" | "live" | "original" | "tree"
  let selectedSubTab = "html";
  let liveEnabled = true;
  let pickMode = false;
  let lastTree = null;
  let selectedNodeId = null;
  let selectedDetails = null;

  function syncPickUi(next) {
    pickMode = Boolean(next);
    pickBtn.classList.toggle("active", pickMode);
    pickBtn.textContent = pickMode ? "Cancel Pick (Esc)" : "Pick Element";
    onPickStateChange?.(pickMode);
  }

  async function togglePickMode(forceState) {
    const tabId = getActiveTabId();
    if (!tabId) return;
    const target = typeof forceState === "boolean" ? forceState : !pickMode;
    try {
      const res = await api.inspector.setPickMode(tabId, target);
      syncPickUi(res.pickMode);
      if (res.pickMode) {
        banner.textContent = "PICK MODE ACTIVE — move mouse over the website and click ANY element to view & edit its code live (press Esc to cancel).";
      } else {
        banner.textContent = "Pick mode canceled.";
      }
    } catch (err) {
      syncPickUi(false);
      onNotice("error", `Pick mode failed: ${err.message}`);
    }
  }

  function updateModeButtons() {
    modeSelectedBtn.classList.toggle("active", mode === "selected");
    modeLiveBtn.classList.toggle("active", mode === "live");
    modeOrigBtn.classList.toggle("active", mode === "original");
    modeTreeBtn.classList.toggle("active", mode === "tree");

    selectedPane.hidden = mode !== "selected";
    splitArea.hidden = mode === "selected";
    treePane.hidden = mode !== "tree";
    searchInput.hidden = mode !== "tree";
    codeViewer.relayout();
    selHtmlEditor.relayout();
    cssOverrideEditor.relayout();
  }

  function renderSelectedEmpty() {
    selTitle.textContent = "No element selected";
    selSize.textContent = "—";
    hlBtn.disabled = true;
    copySelBtn.disabled = true;
    deleteBtn.disabled = true;
    selHtmlEditor.setValue({
      text: "<!-- Click 'Pick Element' (Ctrl+Shift+C), then click anywhere on the website to inspect and edit its HTML/CSS live. -->",
      language: "html",
      label: "No element selected",
      filename: "element.html",
      startEditable: false
    });
    matchedRulesBox.textContent = "";
    selAttrsWrap.textContent = "";
    selComputedWrap.textContent = "";
    selRelatedWrap.textContent = "";
  }

  function renderSelectedView() {
    for (const [id, b] of subButtons.entries()) {
      b.classList.toggle("active", id === selectedSubTab);
    }
    selHtmlWrap.hidden = selectedSubTab !== "html";
    selCssWrap.hidden = selectedSubTab !== "css";
    selAttrsWrap.hidden = selectedSubTab !== "attrs";
    selComputedWrap.hidden = selectedSubTab !== "computed";
    selRelatedWrap.hidden = selectedSubTab !== "related";

    if (!selectedDetails) {
      renderSelectedEmpty();
      return;
    }

    const d = selectedDetails;
    selTitle.textContent = d.selector;
    selSize.textContent = d.box ? `${d.box.width} × ${d.box.height}px` : d.tagName;
    hlBtn.disabled = false;
    copySelBtn.disabled = false;
    deleteBtn.disabled = false;

    if (selectedSubTab === "html") {
      selHtmlEditor.setValue({
        text: d.outerHTML,
        language: "html",
        label: `Live HTML · ${d.selector}`,
        filename: `${d.tagName || "element"}.html`,
        startEditable: true
      });
      selHtmlEditor.relayout();
    } else if (selectedSubTab === "css") {
      inlineInput.value = d.inlineStyle || "";
      matchedRulesBox.textContent = "";
      const ruleHeading = document.createElement("div");
      ruleHeading.className = "section-mini-title";
      ruleHeading.textContent = `Matched CSS Rules (${(d.matchedRules || []).length})`;
      matchedRulesBox.appendChild(ruleHeading);

      if (!d.matchedRules || d.matchedRules.length === 0) {
        const note = document.createElement("div");
        note.className = "empty-note";
        note.textContent = "No author CSS rules matched this element.";
        matchedRulesBox.appendChild(note);
      } else {
        for (const r of d.matchedRules) {
          const card = document.createElement("div");
          card.className = "css-rule-card";
          const head = document.createElement("div");
          head.className = "css-rule-head";
          const sel = document.createElement("span");
          sel.className = "dom-tag";
          sel.textContent = r.selector;
          const src = document.createElement("span");
          src.className = "css-rule-src";
          src.textContent = r.sourceUrl ? `${shortUrl(r.sourceUrl)}${r.sourceLine ? `:${r.sourceLine}` : ""}` : (r.origin === "inspector" ? "inline/live" : "inline <style>");
          head.append(sel, src);

          const body = document.createElement("pre");
          body.className = "css-rule-body";
          body.textContent = r.cssText;

          const loadBtn = makeMiniBtn("Edit Copy Below", () => {
            liveCssBuffer = `${r.selector} {\n  ${r.cssText.replace(/\n\s*/g, "\n  ")}\n}\n`;
            cssOverrideEditor.setValue({
              text: liveCssBuffer,
              language: "css",
              label: `Live CSS Override · ${r.selector}`,
              filename: "live-override.css",
              startEditable: true
            });
          });
          head.appendChild(loadBtn);
          card.append(head, body);
          matchedRulesBox.appendChild(card);
        }
      }

      if (!cssOverrideEditor.getValue() || cssOverrideEditor.getValue().startsWith("/* Add live CSS rules")) {
        liveCssBuffer = `/* Live CSS override (in-memory only · click 'Apply CSS Live') */\n${d.selector} {\n  /* e.g. outline: 2px solid #58a6ff; */\n}\n`;
      }
      cssOverrideEditor.setValue({
        text: liveCssBuffer,
        language: "css",
        label: "Live Page CSS Override (<style id='__wsi_live_css_override__'>)",
        filename: "live-override.css",
        startEditable: true
      });
      cssOverrideEditor.relayout();
    } else if (selectedSubTab === "attrs") {
      renderAttributesEditor(d);
    } else if (selectedSubTab === "computed") {
      renderComputedStyles(d);
    } else if (selectedSubTab === "related") {
      renderRelatedUrls(d);
    }
  }

  function renderAttributesEditor(d) {
    selAttrsWrap.textContent = "";
    const note = document.createElement("div");
    note.className = "panel-description";
    note.textContent = "Edit attributes live on the page (in-memory only; reload reverts).";
    selAttrsWrap.appendChild(note);

    for (const attr of d.attributes || []) {
      const row = document.createElement("div");
      row.className = "attr-edit-row";

      const nameEl = document.createElement("span");
      nameEl.className = "attr-name";
      nameEl.textContent = attr.name;

      const valInput = document.createElement("input");
      valInput.type = "text";
      valInput.className = "tool-search";
      valInput.value = attr.value;

      const saveBtn = makeMiniBtn("Apply", async () => {
        const tabId = getActiveTabId();
        if (!tabId) return;
        try {
          selectedDetails = await api.inspector.setAttribute(tabId, d.nodeId, attr.name, valInput.value);
          onNotice("info", `Updated ${attr.name} live.`);
          renderSelectedView();
        } catch (err) {
          onNotice("error", err.message);
        }
      });

      const remBtn = makeMiniBtn("×", async () => {
        const tabId = getActiveTabId();
        if (!tabId) return;
        try {
          selectedDetails = await api.inspector.removeAttribute(tabId, d.nodeId, attr.name);
          onNotice("info", `Removed attribute ${attr.name}.`);
          renderSelectedView();
        } catch (err) {
          onNotice("error", err.message);
        }
      });

      row.append(nameEl, valInput, saveBtn, remBtn);
      selAttrsWrap.appendChild(row);
    }

    const addRow = document.createElement("div");
    addRow.className = "attr-edit-row attr-add-row";
    const newName = document.createElement("input");
    newName.type = "text";
    newName.className = "tool-search";
    newName.placeholder = "new attribute (e.g. title)";
    const newVal = document.createElement("input");
    newVal.type = "text";
    newVal.className = "tool-search";
    newVal.placeholder = "value";
    const addBtn = makeMiniBtn("Add Live", async () => {
      const tabId = getActiveTabId();
      if (!tabId || !newName.value.trim()) return;
      try {
        selectedDetails = await api.inspector.setAttribute(tabId, d.nodeId, newName.value.trim(), newVal.value);
        onNotice("info", `Added attribute ${newName.value.trim()} live.`);
        renderSelectedView();
      } catch (err) {
        onNotice("error", err.message);
      }
    });
    addBtn.classList.add("btn-apply");
    addRow.append(newName, newVal, addBtn);
    selAttrsWrap.appendChild(addRow);
  }

  function renderComputedStyles(d) {
    selComputedWrap.textContent = "";
    const filter = document.createElement("input");
    filter.type = "search";
    filter.className = "tool-search";
    filter.placeholder = "Filter computed styles...";
    const table = document.createElement("table");
    table.className = "net-table";
    const tbody = document.createElement("tbody");
    table.appendChild(tbody);

    const draw = () => {
      tbody.textContent = "";
      const q = filter.value.trim().toLowerCase();
      for (const prop of d.computed || []) {
        if (q && !`${prop.name} ${prop.value}`.toLowerCase().includes(q)) continue;
        const tr = document.createElement("tr");
        const k = document.createElement("td");
        k.className = "dom-attr";
        k.textContent = prop.name;
        const v = document.createElement("td");
        v.textContent = prop.value;
        tr.append(k, v);
        tbody.appendChild(tr);
      }
    };
    filter.addEventListener("input", draw);
    draw();
    selComputedWrap.append(filter, table);
  }

  function renderRelatedUrls(d) {
    selRelatedWrap.textContent = "";
    if (!d.relatedUrls || d.relatedUrls.length === 0) {
      const note = document.createElement("div");
      note.className = "empty-note";
      note.textContent = "This element has no href, src, poster, action, or srcset URLs.";
      selRelatedWrap.appendChild(note);
      return;
    }
    for (const item of d.relatedUrls) {
      const row = document.createElement("div");
      row.className = "attr-edit-row";
      const k = document.createElement("span");
      k.className = "attr-name";
      k.textContent = item.attr;
      const v = document.createElement("span");
      v.className = "meta-value";
      v.style.flex = "1";
      v.textContent = item.url;
      const copyBtn = makeMiniBtn("Copy", () => api.browser.copyText(item.url).then(() => onNotice("info", "Copied URL.")));
      row.append(k, v, copyBtn);
      selRelatedWrap.appendChild(row);
    }
  }

  async function refresh() {
    const tabId = getActiveTabId();
    if (!tabId) return;
    updateModeButtons();

    try {
      if (mode === "selected") {
        if (selectedNodeId) {
          selectedDetails = await api.inspector.getNodeDetails(tabId, selectedNodeId).catch(() => selectedDetails);
        }
        banner.textContent = "LIVE PREVIEW EDITOR — Edits change ONLY this local browser view, NOT the remote website server. Reload to revert.";
        renderSelectedView();
      } else if (mode === "live") {
        const data = await api.inspector.getLiveHtml(tabId);
        codeViewer.setAllowEdit(true);
        banner.textContent = "Live Rendered DOM — click inside editor, edit any HTML or <style> value (e.g. #081843), then click 'Apply Page HTML' (or Ctrl+S). Reload reverts.";
        codeViewer.setValue({
          text: data.html || "<!-- Empty document -->",
          language: "html",
          label: `Live DOM · ${data.url || "about:blank"}`,
          filename: "live-dom.html",
          badge: "LIVE EDIT · Local Tab Only",
          startEditable: true
        });
      } else if (mode === "original") {
        const data = await api.inspector.getOriginalHtml(tabId);
        codeViewer.setAllowEdit(false);
        banner.textContent = data.available
          ? `Original Server Response (HTTP ${data.status ?? "—"}, ${data.mimeType || "text/html"}) captured from CDP Network (read-only snapshot).`
          : data.note;
        codeViewer.setValue({
          text: data.available ? data.html : `<!-- ${data.note} -->`,
          language: "html",
          label: `Original Response · ${data.url || "about:blank"}`,
          filename: "original-response.html",
          badge: data.available ? "SERVER HTML · READ-ONLY" : "UNAVAILABLE"
        });
      } else {
        codeViewer.setAllowEdit(true);
        banner.textContent = "Interactive Live DOM Tree — click any node to inspect & edit its HTML, CSS, and attributes live.";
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
        for (const prev of treePane.querySelectorAll(".dom-row.selected")) prev.classList.remove("selected");
        row.classList.add("selected");
        const tabId = getActiveTabId();
        if (!tabId) return;
        try {
          selectedDetails = await api.inspector.getNodeDetails(tabId, node.nodeId);
          await api.inspector.highlightNode(tabId, node.nodeId).catch(() => {});
          codeViewer.setValue({
            text: selectedDetails.outerHTML,
            language: "html",
            label: `Element outerHTML · ${selectedDetails.selector}`,
            filename: `${selectedDetails.tagName || "element"}.html`,
            badge: "SELECTED · Click 'Selected' tab to Edit Live"
          });
        } catch (err) {
          onNotice("error", `Failed to inspect element: ${err.message}`);
        }
      });

      row.addEventListener("dblclick", async () => {
        if (!selectedDetails) return;
        mode = "selected";
        updateModeButtons();
        renderSelectedView();
      });

      return wrapper;
    }

    const rootEl = buildEl(rootNode, 0);
    if (rootEl) treePane.appendChild(rootEl);
  }

  function handleNodePicked(payload) {
    syncPickUi(false);
    if (payload && payload.canceled) {
      banner.textContent = "Pick mode canceled.";
      return;
    }
    if (!payload || !payload.details) {
      onNotice("warn", (payload && payload.error) || "Could not read the clicked element.");
      return;
    }
    selectedDetails = payload.details;
    selectedNodeId = payload.details.nodeId;
    mode = "selected";
    selectedSubTab = "html";
    banner.textContent = `Selected ${payload.details.selector} — edit HTML, CSS, or attributes live below (local tab only; reload reverts).`;
    updateModeButtons();
    renderSelectedView();
  }

  pickBtn.addEventListener("click", () => togglePickMode());
  modeSelectedBtn.addEventListener("click", () => { mode = "selected"; refresh(); });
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
    if (tabId) await api.inspector.setLive(tabId, { enabled: liveEnabled }).catch(() => {});
  });

  function onDomChanged(changeCount) {
    metaBadge.textContent = `${changeCount} updates`;
    // Do NOT overwrite the user's code while they are actively editing in Live DOM!
    if (liveEnabled && container.isConnected && !container.hidden && mode === "tree") {
      refresh();
    }
  }

  return {
    element: container,
    refresh,
    onDomChanged,
    handleNodePicked,
    togglePickMode,
    relayout: () => {
      codeViewer.relayout();
      selHtmlEditor.relayout();
      cssOverrideEditor.relayout();
    }
  };
}

function makeMiniBtn(label, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn-mini";
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function shortUrl(raw) {
  try {
    const u = new URL(raw);
    const leaf = u.pathname.split("/").filter(Boolean).pop();
    return leaf || u.host;
  } catch {
    return raw.slice(0, 40);
  }
}
