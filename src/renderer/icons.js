// Safe inline SVG icon builder (static paths only, never untrusted data).
const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = Object.freeze({
  back: "M15 18l-6-6 6-6",
  forward: "M9 18l6-6-6-6",
  reload: "M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6",
  stop: "M6 6l12 12M18 6L6 18",
  home: "M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  plus: "M12 5v14M5 12h14",
  external: "M14 3h7v7M10 14L21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5",
  zoomIn: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35M11 8v6M8 11h6",
  zoomOut: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35M8 11h6",
  dockRight: "M3 4h18v16H3zM14 4v16",
  dockBottom: "M3 4h18v16H3zM3 14h18",
  panel: "M4 4h16v16H4zM15 4v16",
  pick: "M4 4l7 17 2.5-7.5L21 11z"
});

/**
 * Creates a crisp 15x15 outline SVG icon element safely.
 * @param {keyof typeof ICON_PATHS} name
 * @returns {SVGElement}
 */
export function createIcon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", ICON_PATHS[name] || ICON_PATHS.panel);
  svg.appendChild(path);
  return svg;
}
