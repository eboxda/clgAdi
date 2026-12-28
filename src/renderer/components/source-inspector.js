import { createCodeViewer } from "./code-viewer.js";

/**
 * Shared CSS & JavaScript source inspector component.
 * Lists linked/external files (with CDP capture status & unavailable cross-origin indicators),
 * inline <style>/<script> blocks, inline style="" attributes (CSS mode), and accessible source maps (JS mode).
 */
export function createSourceInspector({ kind, api, onNotice, getActiveTabId }) {
  const isCss = kind === "css";
  const container = document.createElement("div");
  container.className = "tool-view";

  const toolbar = document.createElement("div");
  toolbar.className = "tool-toolbar";

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "tool-search";
  searchInput.placeholder = isCss ? "Filter stylesheets or inline styles..." : "Filter scripts...";
  searchInput.setAttribute("aria-label", searchInput.placeholder);

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "btn-mini";
  refreshBtn.textContent = "Refresh";

  const sourceMapBtn = document.createElement("button");
  sourceMapBtn.type = "button";
  sourceMapBtn.className = "btn-mini";
  sourceMapBtn.textContent = "Check Source Map";
  sourceMapBtn.hidden = isCss;
  sourceMapBtn.disabled = true;

  const summaryEl = document.createElement("span");
  summaryEl.className = "tool-meta";
  summaryEl.textContent = "0 items";

  toolbar.append(searchInput, refreshBtn, sourceMapBtn, summaryEl);

  const split = document.createElement("div");
  split.className = "tool-split";

  const listPane = document.createElement("div");
  listPane.className = "asset-list-pane";

  const codeHost = document.createElement("div");
  codeHost.className = "tool-code-host";

  split.append(listPane, codeHost);
  container.append(toolbar, split);

  const codeViewer = createCodeViewer(codeHost, {
    allowEdit: isCss,
    applyLabel: "Apply CSS Live",
    onApply: isCss
      ? async css => {
        const tabId = getActiveTabId();
        if (!tabId) return;
        try {
          await api.inspector.applyLiveCss(tabId, css);
          onNotice("info", "Applied CSS live to the page (in-memory only; reload reverts).");
        } catch (err) {
          onNotice("error", `Live CSS apply failed: ${err.message}`);
        }
      }
      : null,
    onCopy: async text => {
      if (!text) return;
      try {
        await api.browser.copyText(text);
        onNotice("info", `Copied ${isCss ? "CSS" : "JS"} to clipboard.`);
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

  let items = [];
  let selectedId = null;
  let selectedRequestId = null;

  function renderList() {
    listPane.textContent = "";
    const query = searchInput.value.trim().toLowerCase();
    const filtered = items.filter(item => {
      if (!query) return true;
      return `${item.title} ${item.subtitle} ${item.group}`.toLowerCase().includes(query);
    });

    summaryEl.textContent = `${filtered.length} ${isCss ? "CSS" : "JS"} items`;

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent = isCss
        ? "No stylesheets discovered yet. Load a page or click Refresh."
        : "No scripts discovered yet. Load a page or click Refresh.";
      listPane.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = item.id === selectedId ? "asset-row selected" : "asset-row";

      const title = document.createElement("span");
      title.className = "asset-row-title";
      title.textContent = item.title;

      const meta = document.createElement("span");
      meta.className = "asset-row-meta";
      const badge = document.createElement("span");
      badge.className = `status-chip ${item.chipClass}`;
      badge.textContent = item.chip;
      const sub = document.createElement("span");
      sub.textContent = item.subtitle;
      meta.append(badge, sub);

      row.append(title, meta);
      row.addEventListener("click", () => selectItem(item));
      listPane.appendChild(row);
    }
  }

  async function selectItem(item) {
    selectedId = item.id;
    selectedRequestId = item.requestId || null;
    sourceMapBtn.disabled = isCss || !selectedRequestId;
    renderList();

    if (item.inlineText !== undefined) {
      codeViewer.setValue({
        text: item.inlineText || `/* Empty ${isCss ? "style" : "script"} block */`,
        language: isCss ? "css" : "javascript",
        label: item.title,
        filename: item.filename,
        badge: isCss ? "LIVE EDIT · CSS Override" : `${item.group.toUpperCase()} · READ-ONLY`,
        startEditable: isCss
      });
      return;
    }

    if (!item.requestId) {
      codeViewer.setValue({
        text: `/* Response body unavailable for:\n   ${item.title}\n\n   Reason: Not captured in Chromium's CDP buffer (possible cross-origin restriction, cache hit before attach, or reload required). */`,
        language: isCss ? "css" : "javascript",
        label: item.title,
        filename: item.filename,
        badge: "UNAVAILABLE"
      });
      return;
    }

    const tabId = getActiveTabId();
    if (!tabId) return;

    try {
      const resource = await api.resources.getBody(tabId, item.requestId);
      if (!resource || typeof resource.body !== "string") {
        codeViewer.setValue({
          text: `/* Response body unavailable: ${(resource && resource.captureNote) || "Not in CDP buffer."} */`,
          language: isCss ? "css" : "javascript",
          label: item.title,
          filename: item.filename,
          badge: "UNAVAILABLE"
        });
        return;
      }

      const decoded = resource.base64Encoded
        ? _decodeBase64Utf8(resource.body)
        : resource.body;

      codeViewer.setValue({
        text: decoded,
        language: isCss ? "css" : "javascript",
        label: item.title,
        filename: item.filename,
        badge: isCss ? "LIVE EDIT · CSS Override" : "DELIVERED JS (may be minified)",
        startEditable: isCss
      });
    } catch (err) {
      onNotice("error", `Could not read source body: ${err.message}`);
    }
  }

  async function refresh() {
    const tabId = getActiveTabId();
    if (!tabId) return;

    try {
      const data = await api.inspector.getAssets(tabId);
      const next = [];

      if (isCss) {
        const capturedByUrl = new Map((data.capturedCss || []).map(r => [r.url, r]));
        for (const s of data.dom.inlineStyles || []) {
          next.push({
            id: s.id,
            group: "inline",
            title: s.label,
            subtitle: `${s.text.length} chars · media: ${s.media}`,
            chip: "INLINE",
            chipClass: "ok",
            inlineText: s.text,
            filename: `${s.id}.css`
          });
        }
        for (const link of data.dom.styleLinks || []) {
          const cap = capturedByUrl.get(link.href);
          next.push({
            id: link.id,
            group: "external",
            title: link.href || "(empty stylesheet href)",
            subtitle: cap ? `HTTP ${cap.status} · ${formatBytes(cap.size)}` : "Not captured in buffer",
            chip: cap && cap.captured ? "CAPTURED" : "UNCAPTURED",
            chipClass: cap && cap.captured ? "ok" : "warn",
            requestId: cap ? cap.requestId : null,
            filename: safeLeaf(link.href, "stylesheet.css")
          });
          if (cap) capturedByUrl.delete(link.href);
        }
        for (const extra of capturedByUrl.values()) {
          next.push({
            id: `cdp-${extra.requestId}`,
            group: "network",
            title: extra.url,
            subtitle: `HTTP ${extra.status} · ${formatBytes(extra.size)}`,
            chip: extra.captured ? "NETWORK" : "UNCAPTURED",
            chipClass: extra.captured ? "ok" : "warn",
            requestId: extra.requestId,
            filename: safeLeaf(extra.url, "style.css")
          });
        }
        if ((data.dom.inlineStyleAttrs || []).length > 0) {
          const attrText = data.dom.inlineStyleAttrs
            .map(a => `${a.selector} {\n  ${a.value}\n}`)
            .join("\n\n");
          next.push({
            id: "inline-style-attrs",
            group: "attrs",
            title: `Inline style="" attributes (${data.dom.inlineStyleAttrs.length})`,
            subtitle: "Aggregated from DOM elements",
            chip: "ATTRS",
            chipClass: "info",
            inlineText: attrText,
            filename: "inline-style-attributes.css"
          });
        }
      } else {
        const capturedByUrl = new Map((data.capturedJs || []).map(r => [r.url, r]));
        for (const s of data.dom.inlineScripts || []) {
          next.push({
            id: s.id,
            group: "inline",
            title: s.label,
            subtitle: `${s.text.length} chars · ${s.type}`,
            chip: "INLINE",
            chipClass: "ok",
            inlineText: s.text,
            filename: `${s.id}.js`
          });
        }
        for (const ext of data.dom.externalScripts || []) {
          const cap = capturedByUrl.get(ext.src);
          next.push({
            id: ext.id,
            group: "external",
            title: ext.src || "(empty script src)",
            subtitle: cap ? `HTTP ${cap.status} · ${formatBytes(cap.size)}` : "Not captured in buffer",
            chip: cap && cap.captured ? "CAPTURED" : "UNCAPTURED",
            chipClass: cap && cap.captured ? "ok" : "warn",
            requestId: cap ? cap.requestId : null,
            filename: safeLeaf(ext.src, "script.js")
          });
          if (cap) capturedByUrl.delete(ext.src);
        }
        for (const extra of capturedByUrl.values()) {
          next.push({
            id: `cdp-${extra.requestId}`,
            group: "network",
            title: extra.url,
            subtitle: `HTTP ${extra.status} · ${formatBytes(extra.size)}`,
            chip: extra.captured ? "NETWORK" : "UNCAPTURED",
            chipClass: extra.captured ? "ok" : "warn",
            requestId: extra.requestId,
            filename: safeLeaf(extra.url, "script.js")
          });
        }
      }

      items = next;
      renderList();

      if (items.length > 0 && !items.some(i => i.id === selectedId)) {
        selectItem(items[0]);
      }
    } catch (err) {
      onNotice("error", `Failed to collect ${isCss ? "CSS" : "JS"} sources: ${err.message}`);
    }
  }

  sourceMapBtn.addEventListener("click", async () => {
    const tabId = getActiveTabId();
    if (!tabId || !selectedRequestId) return;
    try {
      const map = await api.inspector.getSourceMap(tabId, selectedRequestId);
      if (!map.available) {
        onNotice("warn", map.reason || "Source map unavailable.");
        return;
      }
      const firstEmbedded = (map.sources || []).find(s => s.hasContent);
      if (firstEmbedded) {
        codeViewer.setValue({
          text: firstEmbedded.content,
          language: "javascript",
          label: `Source Map: ${firstEmbedded.path}`,
          filename: safeLeaf(firstEmbedded.path, "mapped-source.js"),
          badge: `SOURCE MAP (${map.kind.toUpperCase()})`
        });
        onNotice("info", `Loaded source map (${map.sources.length} source entries).`);
      } else {
        onNotice("warn", "Source map loaded, but no sourcesContent was embedded.");
      }
    } catch (err) {
      onNotice("error", `Source map error: ${err.message}`);
    }
  });

  refreshBtn.addEventListener("click", refresh);
  searchInput.addEventListener("input", renderList);

  return {
    element: container,
    refresh,
    relayout: () => codeViewer.relayout()
  };
}

function safeLeaf(rawUrl, fallback) {
  try {
    const u = new URL(rawUrl);
    const leaf = u.pathname.split("/").filter(Boolean).pop();
    return leaf || fallback;
  } catch {
    return fallback;
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function _decodeBase64Utf8(base64) {
  try {
    const bin = window.atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return base64;
  }
}
