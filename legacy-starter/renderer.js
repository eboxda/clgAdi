const webview = document.getElementById("browser");
const address = document.getElementById("address");
const content = document.getElementById("content");
const tabs = [...document.querySelectorAll(".tab")];

let activeTab = "html";
let live = true;
let currentSnapshot = null;
let networkRows = [];
let activeWebContentsId = null;
let liveTimer = null;
let selectedCode = "";

const labels = {
  html: ["LIVE DOM", "HTML"],
  css: ["LOADED STYLESHEETS", "CSS"],
  js: ["LOADED JAVASCRIPT", "JS"],
  network: ["NETWORK REQUESTS", "Network"],
  assets: ["DOWNLOADED ASSETS", "Assets"]
};

function setStatus(text) {
  document.getElementById("inspectStatus").textContent = text;
}
function safeText(value) {
  return String(value ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
}
function currentId() {
  return activeWebContentsId;
}
function navigate() {
  let url = address.value.trim();
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) {
    url = /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(url) ? "https://" + url : "https://www.google.com/search?q=" + encodeURIComponent(url);
  }
  try { new URL(url); } catch { setStatus("Enter a valid URL"); return; }
  webview.loadURL(url);
  document.getElementById("browserStatus").textContent = "Loading…";
}
document.getElementById("goBtn").addEventListener("click", navigate);
address.addEventListener("keydown", e => { if (e.key === "Enter") navigate(); });
document.getElementById("backBtn").onclick = () => { if (webview.canGoBack()) webview.goBack(); };
document.getElementById("forwardBtn").onclick = () => { if (webview.canGoForward()) webview.goForward(); };
document.getElementById("reloadBtn").onclick = () => webview.reload();

webview.addEventListener("did-navigate", e => {
  address.value = e.url;
  document.getElementById("pageUrl").textContent = e.url;
});
webview.addEventListener("did-navigate-in-page", e => {
  address.value = e.url;
  document.getElementById("pageUrl").textContent = e.url;
});
webview.addEventListener("page-title-updated", e => {
  document.getElementById("pageTitle").textContent = e.title;
});
webview.addEventListener("did-finish-load", async () => {
  document.getElementById("browserStatus").textContent = "Page loaded";
  activeWebContentsId = webview.getWebContentsId();
  try {
    await window.inspectorAPI.attach(activeWebContentsId);
    await refreshSnapshot();
    await refreshNetwork();
    setStatus("Connected to page");
  } catch (error) {
    setStatus(error.message);
  }
});
webview.addEventListener("did-fail-load", e => {
  if (e.errorCode !== -3) {
    document.getElementById("browserStatus").textContent = "Navigation failed";
    setStatus(e.errorDescription || "Could not load this page");
  }
});

tabs.forEach(tab => tab.addEventListener("click", () => {
  tabs.forEach(t => t.classList.toggle("active", t === tab));
  activeTab = tab.dataset.tab;
  document.getElementById("sectionLabel").textContent = labels[activeTab][0];
  renderActive();
}));

async function refreshSnapshot() {
  if (!currentId()) return;
  try {
    currentSnapshot = await window.inspectorAPI.snapshot(currentId());
    document.getElementById("resourceCount").textContent = `${currentSnapshot.resources} captured resources`;
    renderActive();
  } catch (error) {
    setStatus("Snapshot error: " + error.message);
  }
}
async function refreshNetwork() {
  if (!currentId()) return;
  try {
    networkRows = await window.inspectorAPI.network(currentId());
    if (activeTab === "network") renderNetwork();
  } catch {}
}
function showCode(text) {
  selectedCode = text || "";
  content.innerHTML = `<pre class="code-view">${safeText(selectedCode)}</pre>`;
}
function renderHTML() {
  showCode(currentSnapshot?.html || "Navigate to a website to inspect its HTML.");
}
function renderResourceCode(kind) {
  if (!currentSnapshot) return showCode("Navigate to a website first.");
  const isCss = kind === "css";
  const inline = isCss ? currentSnapshot.styles.inline : currentSnapshot.scripts.inline;
  const external = isCss ? currentSnapshot.cssResources : currentSnapshot.jsResources;
  const links = isCss ? currentSnapshot.styles.links : currentSnapshot.scripts.links;
  let sections = [];
  inline.forEach((item, i) => sections.push(`/* ${item.name} */\n${item.text}`));
  external.forEach((item, i) => {
    const body = item.base64Encoded ? "[Binary/base64 response — not shown as text]" : item.body;
    sections.push(`/* ${item.url} */\n${body || "[No captured response body]"}`);
  });
  const capturedUrls = new Set(external.map(x => x.url));
  links.forEach(link => {
    if (!capturedUrls.has(link.href)) sections.push(`/* ${link.href} */\n[Linked resource was not captured. It may be blocked, cached, or unavailable.]`);
  });
  showCode(sections.length ? sections.join("\n\n/* -------------------------------- */\n\n") : `No ${kind.toUpperCase()} resources found on this page.`);
}
function renderNetwork() {
  content.innerHTML = `<table class="network-table"><thead><tr><th>TYPE</th><th>STATUS</th><th>REQUEST</th></tr></thead><tbody>${
    networkRows.slice().reverse().map(row => `<tr><td><span class="pill">${safeText(row.type)}</span></td><td>${safeText(row.status)}</td><td title="${safeText(row.url)}">${safeText(row.url)}</td></tr>`).join("")
  }</tbody></table>`;
  selectedCode = networkRows.map(r => `${r.method || "GET"} ${r.status} ${r.type} ${r.url}`).join("\n");
}
async function renderAssets() {
  if (!currentId()) return showCode("Navigate to a website first.");
  const resources = await window.inspectorAPI.resources(currentId());
  const images = resources.filter(r => (r.mimeType || "").startsWith("image/"));
  const fonts = resources.filter(r => /font|woff|ttf|otf/.test((r.mimeType || "") + " " + r.url));
  const makeRows = (items, kind) => items.map(r => `<div class="resource-row"><div class="resource-main"><div class="resource-name">${safeText(r.url)}</div><div class="resource-meta">${safeText(r.mimeType)} · ${r.captured ? "captured" : "not captured"}</div></div></div>`).join("");
  content.innerHTML = `<div class="asset-header">Images: ${images.length} · Fonts: ${fonts.length}<p>Only resources whose response bodies were captured can be exported.</p><div style="display:flex;gap:8px;margin-top:10px"><button id="downloadImages" class="primary" style="border:0;border-radius:5px;padding:7px 10px">Download Images</button><button id="downloadFonts" class="primary" style="border:0;border-radius:5px;padding:7px 10px">Download Fonts</button></div></div><div class="asset-group">IMAGES</div><div class="resource-list">${makeRows(images, "images") || '<div class="hint">No image resources detected.</div>'}</div><div class="asset-group">FONTS</div><div class="resource-list">${makeRows(fonts, "fonts") || '<div class="hint">No font resources detected.</div>'}</div>`;
  selectedCode = [...images, ...fonts].map(r => `${r.mimeType} ${r.captured ? "captured" : "not captured"} ${r.url}`).join("\n");
  document.getElementById("downloadImages").onclick = async () => {
    const result = await window.inspectorAPI.export(currentId(), "images");
    setStatus(result.canceled ? "Export cancelled" : `Saved ${result.saved} images · skipped ${result.skipped}`);
  };
  document.getElementById("downloadFonts").onclick = async () => {
    const result = await window.inspectorAPI.export(currentId(), "fonts");
    setStatus(result.canceled ? "Export cancelled" : `Saved ${result.saved} fonts · skipped ${result.skipped}`);
  };
}
function renderActive() {
  if (activeTab === "html") renderHTML();
  else if (activeTab === "css" || activeTab === "js") renderResourceCode(activeTab);
  else if (activeTab === "network") renderNetwork();
  else if (activeTab === "assets") renderAssets();
}
document.getElementById("refreshBtn").onclick = async () => {
  await refreshSnapshot();
  await refreshNetwork();
  setStatus("Inspection refreshed");
};
document.getElementById("copyBtn").onclick = async () => {
  try {
    if (activeTab === "html" || activeTab === "css" || activeTab === "js") {
      await navigator.clipboard.writeText(selectedCode);
    } else {
      await navigator.clipboard.writeText(selectedCode || "");
    }
    setStatus("Copied to clipboard");
  } catch { setStatus("Clipboard permission unavailable"); }
};
document.getElementById("saveBtn").onclick = async () => {
  if (!currentId()) return setStatus("Load a website first");
  const result = await window.inspectorAPI.export(currentId(), activeTab === "assets" ? "images" : "all");
  setStatus(result.canceled ? "Export cancelled" : `Saved ${result.saved} files · skipped ${result.skipped}`);
};
document.getElementById("downloadAllBtn").onclick = async () => {
  if (!currentId()) return setStatus("Load a website first");
  try {
    const result = await window.inspectorAPI.export(currentId(), "all");
    setStatus(result.canceled ? "Export cancelled" : `Exported ${result.saved} files to ${result.folder}`);
  } catch (e) { setStatus("Export failed: " + e.message); }
};
document.getElementById("liveBtn").onclick = e => {
  live = !live;
  e.currentTarget.classList.toggle("active", live);
  e.currentTarget.textContent = live ? "● Live" : "○ Paused";
  document.getElementById("liveDot").style.background = live ? "#65d7a2" : "#77849b";
  setStatus(live ? "Live monitoring enabled" : "Live monitoring paused");
};
window.inspectorAPI.onNetwork(rows => {
  networkRows = rows;
  if (activeTab === "network") renderNetwork();
});

liveTimer = setInterval(() => {
  if (live && currentId() && !webview.isLoading()) {
    refreshSnapshot();
    refreshNetwork();
  }
}, 3000);

window.addEventListener("beforeunload", () => clearInterval(liveTimer));