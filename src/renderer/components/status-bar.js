/**
 * Renders the bottom status bar with active tab status, isolation state, and runtime info.
 * @param {HTMLElement} container
 */
export function createStatusBar(container) {
  function render(state) {
    container.textContent = "";

    const activeTab = state.tabs.find(tab => tab.id === state.activeTabId) || null;

    const left = document.createElement("div");
    left.className = "status-group";

    const dot = document.createElement("span");
    dot.className = activeTab && activeTab.crashed
      ? "status-dot error"
      : activeTab && activeTab.isLoading
        ? "status-dot loading"
        : "status-dot";

    const statusText = document.createElement("span");
    statusText.className = "status-item";
    statusText.appendChild(dot);

    const statusLabel = document.createElement("span");
    if (!activeTab) statusLabel.textContent = "No active tab";
    else if (activeTab.crashed) statusLabel.textContent = "Renderer stopped";
    else if (activeTab.isLoading) statusLabel.textContent = "Loading page...";
    else if (activeTab.lastError) statusLabel.textContent = activeTab.lastError;
    else statusLabel.textContent = activeTab.url === "about:blank" ? "Ready" : activeTab.url;
    statusText.appendChild(statusLabel);

    left.appendChild(statusText);

    const right = document.createElement("div");
    right.className = "status-group";

    const isolation = document.createElement("span");
    isolation.className = "status-item";
    isolation.textContent = "WebContentsView · Sandbox ON";
    right.appendChild(isolation);

    if (state.appInfo) {
      const runtime = document.createElement("span");
      runtime.className = "status-item";
      runtime.textContent = `Electron ${state.appInfo.electron} · Chromium ${state.appInfo.chrome}`;
      right.appendChild(runtime);
    }

    container.append(left, right);
  }

  return { render };
}
