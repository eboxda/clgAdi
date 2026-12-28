/**
 * Controls the resizable split pane between the native WebContentsView viewport
 * and the HTML-based Inspector pane, reporting exact DIP bounds to Main.
 */
export function createSplitPane({ workspaceEl, viewportSlotEl, inspectorEl, resizerEl, onBoundsChange }) {
  let dockMode = "right";
  let inspectorVisible = true;
  let splitRatio = 0.58;
  let rafId = 0;

  function applyLayout() {
    workspaceEl.classList.toggle("dock-right", dockMode === "right");
    workspaceEl.classList.toggle("dock-bottom", dockMode === "bottom");
    resizerEl.setAttribute("aria-orientation", dockMode === "right" ? "vertical" : "horizontal");

    inspectorEl.classList.toggle("collapsed", !inspectorVisible);
    resizerEl.hidden = !inspectorVisible;

    if (!inspectorVisible) {
      inspectorEl.style.width = "";
      inspectorEl.style.height = "";
      scheduleBoundsSync();
      return;
    }

    const rect = workspaceEl.getBoundingClientRect();
    const resizerSize = 5;
    if (dockMode === "right") {
      const available = Math.max(500, rect.width - resizerSize);
      const browserWidth = Math.max(240, Math.min(available - 260, Math.round(available * splitRatio)));
      const inspectorWidth = Math.max(260, available - browserWidth);
      inspectorEl.style.width = `${inspectorWidth}px`;
      inspectorEl.style.height = "";
    } else {
      const available = Math.max(320, rect.height - resizerSize);
      const browserHeight = Math.max(160, Math.min(available - 160, Math.round(available * splitRatio)));
      const inspectorHeight = Math.max(160, available - browserHeight);
      inspectorEl.style.height = `${inspectorHeight}px`;
      inspectorEl.style.width = "";
    }
    scheduleBoundsSync();
  }

  function pushBounds() {
    rafId = 0;
    const r = viewportSlotEl.getBoundingClientRect();
    onBoundsChange({
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.max(0, Math.round(r.width)),
      height: Math.max(0, Math.round(r.height))
    });
  }

  function scheduleBoundsSync() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(pushBounds);
  }

  let dragging = false;
  resizerEl.addEventListener("pointerdown", event => {
    dragging = true;
    resizerEl.classList.add("dragging");
    resizerEl.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  resizerEl.addEventListener("pointermove", event => {
    if (!dragging) return;
    const rect = workspaceEl.getBoundingClientRect();
    if (dockMode === "right" && rect.width > 0) {
      const raw = (event.clientX - rect.left) / rect.width;
      splitRatio = Math.max(0.25, Math.min(0.78, raw));
    } else if (dockMode === "bottom" && rect.height > 0) {
      const raw = (event.clientY - rect.top) / rect.height;
      splitRatio = Math.max(0.25, Math.min(0.78, raw));
    }
    applyLayout();
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    resizerEl.classList.remove("dragging");
  };
  resizerEl.addEventListener("pointerup", endDrag);
  resizerEl.addEventListener("pointercancel", endDrag);

  resizerEl.addEventListener("dblclick", () => {
    splitRatio = 0.58;
    applyLayout();
  });

  resizerEl.addEventListener("keydown", event => {
    const step = 0.04;
    if (
      (dockMode === "right" && event.key === "ArrowLeft") ||
      (dockMode === "bottom" && event.key === "ArrowUp")
    ) {
      splitRatio = Math.max(0.25, splitRatio - step);
      applyLayout();
    } else if (
      (dockMode === "right" && event.key === "ArrowRight") ||
      (dockMode === "bottom" && event.key === "ArrowDown")
    ) {
      splitRatio = Math.min(0.78, splitRatio + step);
      applyLayout();
    }
  });

  const observer = new ResizeObserver(() => {
    applyLayout();
  });
  observer.observe(workspaceEl);
  observer.observe(viewportSlotEl);
  window.addEventListener("resize", scheduleBoundsSync);

  function render(state) {
    const changed = dockMode !== state.dockMode || inspectorVisible !== state.inspectorVisible;
    dockMode = state.dockMode;
    inspectorVisible = state.inspectorVisible;
    if (changed) applyLayout();
    else scheduleBoundsSync();
  }

  return { render, scheduleBoundsSync, applyLayout };
}
