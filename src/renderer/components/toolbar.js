import { createIcon } from "../icons.js";

function makeIconButton(iconName, label, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "icon-btn";
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.appendChild(createIcon(iconName));
  btn.addEventListener("click", onClick);
  return btn;
}

/**
 * Builds the browser navigation toolbar with address bar, zoom, external link, and dock controls.
 * @param {HTMLElement} container
 * @param {object} handlers
 */
export function createToolbar(container, handlers) {
  const navGroup = document.createElement("div");
  navGroup.className = "toolbar-group";

  const backBtn = makeIconButton("back", "Back (Alt+Left)", handlers.onBack);
  const forwardBtn = makeIconButton("forward", "Forward (Alt+Right)", handlers.onForward);
  const reloadStopBtn = makeIconButton("reload", "Reload (Ctrl+R)", handlers.onReloadOrStop);
  const homeBtn = makeIconButton("home", "Home (Alt+Home)", handlers.onHome);

  navGroup.append(backBtn, forwardBtn, reloadStopBtn, homeBtn);

  const form = document.createElement("form");
  form.className = "address-form";
  form.setAttribute("autocomplete", "off");

  const securityPill = document.createElement("span");
  securityPill.className = "security-pill";
  securityPill.textContent = "READY";

  const addressInput = document.createElement("input");
  addressInput.type = "text";
  addressInput.className = "address-input";
  addressInput.placeholder = "Enter http(s) URL or search term...";
  addressInput.setAttribute("aria-label", "Address bar");
  addressInput.setAttribute("spellcheck", "false");

  const goBtn = document.createElement("button");
  goBtn.type = "submit";
  goBtn.className = "go-btn";
  goBtn.textContent = "Go";

  form.append(securityPill, addressInput, goBtn);
  form.addEventListener("submit", event => {
    event.preventDefault();
    handlers.onNavigate(addressInput.value);
    addressInput.blur();
  });

  let inputFocused = false;
  addressInput.addEventListener("focus", () => {
    inputFocused = true;
    addressInput.select();
  });
  addressInput.addEventListener("blur", () => {
    inputFocused = false;
  });

  const rightGroup = document.createElement("div");
  rightGroup.className = "toolbar-group";

  const zoomOutBtn = makeIconButton("zoomOut", "Zoom out (Ctrl+-)", () => handlers.onZoom("out"));
  const zoomLabel = document.createElement("button");
  zoomLabel.type = "button";
  zoomLabel.className = "zoom-label";
  zoomLabel.title = "Reset zoom (Ctrl+0)";
  zoomLabel.textContent = "100%";
  zoomLabel.addEventListener("click", () => handlers.onZoom("reset"));
  const zoomInBtn = makeIconButton("zoomIn", "Zoom in (Ctrl+=)", () => handlers.onZoom("in"));

  const divider = document.createElement("span");
  divider.className = "toolbar-divider";

  const pickBtn = makeIconButton("pick", "Pick element on page to inspect & edit (Ctrl+Shift+C)", handlers.onTogglePick);
  const externalBtn = makeIconButton("external", "Open in default browser", handlers.onOpenExternal);
  const dockBtn = makeIconButton("dockRight", "Toggle dock orientation (Ctrl+Shift+D)", handlers.onToggleDock);
  const inspectorBtn = makeIconButton("panel", "Toggle inspector pane (Ctrl+Shift+I)", handlers.onToggleInspector);

  rightGroup.append(zoomOutBtn, zoomLabel, zoomInBtn, divider, pickBtn, externalBtn, dockBtn, inspectorBtn);
  container.append(navGroup, form, rightGroup);

  function render(state) {
    const activeTab = state.tabs.find(tab => tab.id === state.activeTabId) || null;
    backBtn.disabled = !activeTab || !activeTab.canGoBack;
    forwardBtn.disabled = !activeTab || !activeTab.canGoForward;
    reloadStopBtn.disabled = !activeTab;
    homeBtn.disabled = !activeTab;
    externalBtn.disabled = !activeTab || !/^https?:\/\//i.test(activeTab.url || "");

    reloadStopBtn.textContent = "";
    reloadStopBtn.appendChild(createIcon(activeTab && activeTab.isLoading ? "stop" : "reload"));
    reloadStopBtn.title = activeTab && activeTab.isLoading ? "Stop loading" : "Reload (Ctrl+R)";
    reloadStopBtn.setAttribute("aria-label", reloadStopBtn.title);

    if (!inputFocused) {
      addressInput.value = activeTab && activeTab.url !== "about:blank" ? (activeTab.url || "") : "";
    }

    const url = activeTab ? String(activeTab.url || "") : "";
    if (url.startsWith("https://")) {
      securityPill.className = "security-pill https";
      securityPill.textContent = "HTTPS";
    } else if (url.startsWith("http://")) {
      securityPill.className = "security-pill http";
      securityPill.textContent = "HTTP";
    } else {
      securityPill.className = "security-pill";
      securityPill.textContent = "BLANK";
    }

    const zoomPct = Math.round(((activeTab && activeTab.zoomFactor) || 1) * 100);
    zoomLabel.textContent = `${zoomPct}%`;

    dockBtn.textContent = "";
    dockBtn.appendChild(createIcon(state.dockMode === "right" ? "dockBottom" : "dockRight"));
    dockBtn.title = state.dockMode === "right" ? "Dock inspector to bottom (Ctrl+Shift+D)" : "Dock inspector to right (Ctrl+Shift+D)";

    pickBtn.classList.toggle("active", Boolean(state.pickMode));
    pickBtn.disabled = !activeTab;
    inspectorBtn.classList.toggle("active", state.inspectorVisible);
  }

  function focusAddressBar() {
    addressInput.focus();
    addressInput.select();
  }

  return { render, focusAddressBar };
}
