import { createIcon } from "../icons.js";

/**
 * Creates and manages the multi-tab strip component.
 * @param {HTMLElement} container
 * @param {{ onSelect: (id: number) => void, onClose: (id: number) => void, onCreate: () => void }} handlers
 */
export function createTabBar(container, handlers) {
  function render(state) {
    container.textContent = "";

    for (const tab of state.tabs) {
      const btn = document.createElement("div");
      btn.className = tab.id === state.activeTabId ? "tab-item active" : "tab-item";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(tab.id === state.activeTabId));
      btn.setAttribute("tabindex", tab.id === state.activeTabId ? "0" : "-1");
      btn.title = tab.title ? `${tab.title}\n${tab.url || ""}` : (tab.url || "New Tab");

      btn.addEventListener("click", () => handlers.onSelect(tab.id));
      btn.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          handlers.onSelect(tab.id);
        }
      });

      if (tab.isLoading) {
        const dot = document.createElement("span");
        dot.className = "tab-dot loading";
        btn.appendChild(dot);
      } else if (tab.crashed || tab.lastError) {
        const dot = document.createElement("span");
        dot.className = "tab-dot error";
        btn.appendChild(dot);
      } else if (tab.favicon) {
        const img = document.createElement("img");
        img.className = "tab-favicon";
        img.src = tab.favicon;
        img.alt = "";
        img.addEventListener("error", () => {
          const fallback = document.createElement("span");
          fallback.className = "tab-dot";
          img.replaceWith(fallback);
        }, { once: true });
        btn.appendChild(img);
      } else {
        const dot = document.createElement("span");
        dot.className = "tab-dot";
        btn.appendChild(dot);
      }

      const title = document.createElement("span");
      title.className = "tab-title";
      title.textContent = tab.title || (tab.url === "about:blank" ? "New Tab" : tab.url) || "New Tab";
      btn.appendChild(title);

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "tab-close";
      closeBtn.setAttribute("aria-label", `Close ${title.textContent}`);
      closeBtn.textContent = "×";
      closeBtn.addEventListener("click", event => {
        event.stopPropagation();
        handlers.onClose(tab.id);
      });
      btn.appendChild(closeBtn);

      container.appendChild(btn);
    }

    const newTabBtn = document.createElement("button");
    newTabBtn.type = "button";
    newTabBtn.className = "tab-new-btn";
    newTabBtn.title = "New Tab (Ctrl+T)";
    newTabBtn.setAttribute("aria-label", "New tab");
    newTabBtn.appendChild(createIcon("plus"));
    newTabBtn.addEventListener("click", () => handlers.onCreate());
    container.appendChild(newTabBtn);
  }

  return { render };
}
