/**
 * CDP Network Monitor panel with filtering, pause/resume, preserve log, clear,
 * memory budget indicator, and redacted request/response detail inspector.
 */
export function createNetworkMonitor({ api, onNotice, getActiveTabId }) {
  const container = document.createElement("div");
  container.className = "tool-view";

  const toolbar = document.createElement("div");
  toolbar.className = "tool-toolbar";

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "tool-search";
  searchInput.placeholder = "Filter URL, method, MIME, status...";
  searchInput.setAttribute("aria-label", "Filter network requests");

  const catSelect = document.createElement("select");
  catSelect.className = "tool-select";
  for (const [val, label] of [
    ["all", "All"],
    ["html", "HTML"],
    ["css", "CSS"],
    ["js", "JS"],
    ["images", "Images"],
    ["fonts", "Fonts"],
    ["media", "Media"],
    ["other", "Other"]
  ]) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = label;
    catSelect.appendChild(opt);
  }

  const pauseBtn = document.createElement("button");
  pauseBtn.type = "button";
  pauseBtn.className = "btn-mini";
  pauseBtn.textContent = "Pause";

  const preserveBtn = document.createElement("button");
  preserveBtn.type = "button";
  preserveBtn.className = "btn-mini";
  preserveBtn.textContent = "Preserve Log";

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "btn-mini";
  clearBtn.textContent = "Clear";

  const statsEl = document.createElement("span");
  statsEl.className = "tool-meta";
  statsEl.textContent = "0 requests · 0 B";

  toolbar.append(searchInput, catSelect, pauseBtn, preserveBtn, clearBtn, statsEl);

  const tableWrap = document.createElement("div");
  tableWrap.className = "net-table-wrap";

  const table = document.createElement("table");
  table.className = "net-table";
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const h of ["Status", "Method", "Type", "Size", "Time", "URL"]) {
    const th = document.createElement("th");
    th.textContent = h;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  const tbody = document.createElement("tbody");
  table.append(thead, tbody);
  tableWrap.appendChild(table);

  const detailPane = document.createElement("div");
  detailPane.className = "net-detail-pane";
  detailPane.hidden = true;

  container.append(toolbar, tableWrap, detailPane);

  let requests = [];
  let stats = null;
  let selectedId = null;

  function renderTable() {
    tbody.textContent = "";
    const query = searchInput.value.trim().toLowerCase();
    const cat = catSelect.value;

    const filtered = requests.filter(r => {
      if (cat !== "all" && r.category !== cat) return false;
      if (query) {
        const hay = `${r.url} ${r.method} ${r.mimeType} ${r.resourceType} ${r.status}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (stats) {
      statsEl.textContent = `${filtered.length}/${stats.requestCount} req · ${formatBytes(stats.totalBodyBytes)} / ${formatBytes(stats.maxTotalBytes)}`;
      pauseBtn.classList.toggle("active", stats.paused);
      pauseBtn.textContent = stats.paused ? "Resume" : "Pause";
      preserveBtn.classList.toggle("active", stats.preserveLog);
    }

    if (filtered.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.className = "net-empty";
      td.textContent = "No network requests captured yet. Reload or navigate in the browser pane.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const r of filtered.slice(-400)) {
      const tr = document.createElement("tr");
      if (r.requestId === selectedId) tr.className = "selected";
      if (r.failed || (typeof r.status === "number" && r.status >= 400)) tr.classList.add("net-error");

      const statusTd = document.createElement("td");
      statusTd.textContent = r.fromCache ? `${r.status} (cache)` : String(r.status);
      const methodTd = document.createElement("td");
      methodTd.textContent = r.method;
      const typeTd = document.createElement("td");
      typeTd.textContent = r.resourceType;
      const sizeTd = document.createElement("td");
      sizeTd.textContent = r.size ? formatBytes(r.size) : (r.encodedDataLength ? formatBytes(r.encodedDataLength) : "—");
      const timeTd = document.createElement("td");
      timeTd.textContent = typeof r.durationMs === "number" ? `${r.durationMs} ms` : "—";
      const urlTd = document.createElement("td");
      urlTd.className = "net-url-cell";
      urlTd.textContent = r.safeUrl || r.url;
      urlTd.title = r.url;

      tr.append(statusTd, methodTd, typeTd, sizeTd, timeTd, urlTd);
      tr.addEventListener("click", () => showDetail(r.requestId));
      tbody.appendChild(tr);
    }
  }

  async function showDetail(requestId) {
    selectedId = requestId;
    renderTable();
    const tabId = getActiveTabId();
    if (!tabId) return;

    try {
      const detail = await api.network.detail(tabId, requestId);
      if (!detail) return;
      detailPane.hidden = false;
      detailPane.textContent = "";

      const header = document.createElement("div");
      header.className = "net-detail-header";
      const title = document.createElement("strong");
      title.textContent = `${detail.method} ${detail.status} · ${detail.safeUrl}`;
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "btn-mini";
      closeBtn.textContent = "Close";
      closeBtn.addEventListener("click", () => {
        detailPane.hidden = true;
        selectedId = null;
        renderTable();
      });
      header.append(title, closeBtn);

      const meta = document.createElement("div");
      meta.className = "net-detail-meta";
      meta.textContent = `MIME: ${detail.mimeType || "—"} · Initiator: ${detail.initiator || "—"} · Capture: ${detail.captureState}${detail.captureNote ? ` (${detail.captureNote})` : ""} · Sensitive headers redacted by default.`;

      const pre = document.createElement("pre");
      pre.className = "net-detail-pre";
      pre.textContent = JSON.stringify({
        redirects: detail.redirects || [],
        requestHeaders: detail.requestHeaders || {},
        responseHeaders: detail.responseHeaders || {}
      }, null, 2);

      detailPane.append(header, meta, pre);
    } catch (err) {
      onNotice("error", err.message);
    }
  }

  async function refresh() {
    const tabId = getActiveTabId();
    if (!tabId) return;
    try {
      const data = await api.network.list(tabId, {});
      requests = data.requests || [];
      stats = data.stats || null;
      renderTable();
    } catch (err) {
      onNotice("error", err.message);
    }
  }

  function updateBatch(payload) {
    requests = payload.requests || [];
    stats = payload.stats || null;
    renderTable();
  }

  pauseBtn.addEventListener("click", async () => {
    const tabId = getActiveTabId();
    if (!tabId) return;
    const nextPaused = !(stats && stats.paused);
    stats = await api.network.setPaused(tabId, nextPaused);
    renderTable();
  });

  preserveBtn.addEventListener("click", async () => {
    const tabId = getActiveTabId();
    if (!tabId) return;
    const next = !(stats && stats.preserveLog);
    stats = await api.network.setPreserve(tabId, next);
    renderTable();
  });

  clearBtn.addEventListener("click", async () => {
    const tabId = getActiveTabId();
    if (!tabId) return;
    const data = await api.network.clear(tabId);
    requests = data.requests || [];
    stats = data.stats || null;
    detailPane.hidden = true;
    selectedId = null;
    renderTable();
  });

  searchInput.addEventListener("input", renderTable);
  catSelect.addEventListener("change", renderTable);

  return {
    element: container,
    refresh,
    updateBatch
  };
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
