/** Outlines for icons, drawn on a 20 by 20 grid. */
const ICONS = {
  text: "M4.5 5V4h11v1M10 4v12M7.5 16h5",
  bulletList: "M4 5.5h.01M4 10h.01M4 14.5h.01M7.5 5.5h9M7.5 10h9M7.5 14.5h9",
  rectangle: "M3.5 5.5h13v9h-13z",
  textBox: "M3.5 4.5h13v11h-13zM7 8V7.5h6V8M10 7.5v5M8.75 12.5h2.5",
  circle: "M10 3.5a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13z",
  line: "M4 16L16 4",
  arrow: "M4 16L15.5 4.5M9 4.5h6.5V11",
  chart: "M3.5 3.5v13h13M7 13.5v-4M10.5 13.5V6M14 13.5V8.5",
  table: "M3.5 4.5h13v11h-13zM3.5 8h13M3.5 11.75h13M8.5 4.5v11",
  equation: "M15 5.5V4H5l5 6-5 6h10v-1.5",
  image: "M3.5 4.5h13v11h-13zM3.5 13l4-4 3.5 3.5 2-2 3.5 3.5M12.5 7.5h.01",
  video: "M3 4.5h14v11H3zM8.5 7.5l4 2.5-4 2.5z",
  component: "M10 2.8l6 3.4v7.6l-6 3.4-6-3.4V6.2zM4 6.2l6 3.4 6-3.4M10 9.6v7.6",
  slide: "M2.5 4.5h15v11h-15zM10 7.5v5M7.5 10h5",
  undo: "M7.5 4.5L4 8l3.5 3.5M4 8h8a4 4 0 0 1 0 8H9",
  redo: "M12.5 4.5L16 8l-3.5 3.5M16 8H8a4 4 0 0 0 0 8h3",
  settings:
    "M15.43 7.96L17.32 8.36L17.32 11.64L15.43 12.04L15.28 12.39L16.33 14.02L14.02 16.33L12.39 15.28L12.04 15.43L11.64 17.32L8.36 17.32L7.96 15.43L7.61 15.28L5.98 16.33L3.67 14.02L4.72 12.39L4.57 12.04L2.68 11.64L2.68 8.36L4.57 7.96L4.72 7.61L3.67 5.98L5.98 3.67L7.61 4.72L7.96 4.57L8.36 2.68L11.64 2.68L12.04 4.57L12.39 4.72L14.02 3.67L16.33 5.98L15.28 7.61zM10 7.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5z",
  play: "M6 4l10 6-10 6z",
  pause: "M6 4.5h2.5v11H6zM11.5 4.5H14v11h-2.5z",
  plus: "M10 4.5v11M4.5 10h11",
  chevronDown: "M5.5 8l4.5 4.5L14.5 8",
  present: "M2.5 3.5h15v10h-15zM10 13.5V17M6.5 17h7M8.5 6.5l3.5 2-3.5 2z",
  code: "M7 6l-4 4 4 4M13 6l4 4-4 4M11 4.5l-2 11",
  grid: "M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM11.5 11.5h5v5h-5z",
  theme:
    "M10 3a7 7 0 1 0 0 14c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5S11.3 11.5 12.5 11.5H14a3 3 0 0 0 3-3C17 5.5 14 3 10 3zM6.5 9h.01M8.5 6h.01M12 6h.01",
  filter: "M3.5 4.5h13l-5 6v5l-3-1.5v-3.5z",
  model: "M10 3l5.5 3v6L10 15l-5.5-3V6zM4.5 6l5.5 3 5.5-3M10 9v6M3.5 17.5h13",
  images: "M5.5 6.5V3.5h11v9h-3M2.5 6.5h11v10h-11zM2.5 14l3-3 3 3 1.5-1.5 3 3",
  export: "M10 3v10M6 9l4 4 4-4M4 14.5V17h12v-2.5",
  unlock: "M5 9.5h10v7H5zM12.5 9.5V6.5a2.5 2.5 0 0 0-5 0",
  openExternal: "M8.5 4.5h-4v11h11v-4M11.5 3.5h5v5M16.5 3.5l-7 7",
  zoomIn: "M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM12.2 12.2L16.5 16.5M8.5 6.5v4M6.5 8.5h4",
  zoomOut: "M8.5 3.5a5 5 0 1 1 0 10a5 5 0 1 1 0-10zM12.2 12.2L16.5 16.5M6.5 8.5h4",
  close: "M5 5l10 10M15 5L5 15",
  chat: "M3.5 4.5h13v9h-7l-4 3v-3h-2z",
  alignLeft: "M3.5 3v14M6.5 6h9v3h-9zM6.5 11h5v3h-5z",
  alignCenter: "M10 3v14M5 6h10v3H5zM7 11h6v3H7z",
  alignRight: "M16.5 3v14M4.5 6h9v3h-9zM8.5 11h5v3h-5z",
  alignTop: "M3 3.5h14M6 6.5v9h3v-9zM11 6.5v5h3v-5z",
  alignMiddle: "M3 10h14M6 5v10h3V5zM11 7v6h3V7z",
  alignBottom: "M3 16.5h14M6 4.5v9h3v-9zM11 8.5v5h3v-5z",
  distributeX: "M3.5 3v14M16.5 3v14M8 6.5h4v7H8z",
  distributeY: "M3 3.5h14M3 16.5h14M6.5 8h7v4h-7z",
  copy: "M7.5 7.5h9v9h-9zM12.5 7.5V3.5h-9v9h4",
  moveToNewBuild: "M4 3.5h12v5H4zM10 11v5.5M7.5 14l2.5 2.5 2.5-2.5",
  joinPreviousBuild: "M4 3.5h12v5H4zM10 16.5V11M7.5 13.5L10 11l2.5 2.5",
  trash: "M4 6h12M8 6V4h4v2M5.5 6l1 10.5h7l1-10.5",
  sparkle: "M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6z",
  target: "M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4M10 8v4M8 10h4",
  history: "M3.5 10a6.5 6.5 0 1 0 2-4.7M3.5 3.5v3h3M10 6.5V10l2.5 1.5",
  shapes: "M3.5 3.5h7v7h-7zM13 9a4 4 0 1 1 0 8a4 4 0 1 1 0-8z",
  view: "M2.5 4h15v12h-15zM7 4v12M13 4v12",
  sidebarLeft: "M2.5 4h15v12h-15zM7 4v12",
  sidebarRight: "M2.5 4h15v12h-15zM13 4v12",
  panelBottom: "M2.5 4h15v12h-15zM2.5 12h15",
  keyboard: "M2.5 5.5h15v9h-15zM5.5 8.5h.01M8.5 8.5h.01M11.5 8.5h.01M14.5 8.5h.01M6.5 11.5h7",
  properties: "M4 5h12M4 10h12M4 15h12M7 3.5v3M13 8.5v3M9 13.5v3",
  forward: "M3 12.5l7 3.5 7-3.5M10 3v8.5M6.5 6.5L10 3l3.5 3.5",
  backward: "M3 7.5l7-3.5 7 3.5M10 17V8.5M6.5 13.5L10 17l3.5-3.5",
  group:
    "M3 6.5V3h3.5M13.5 3H17v3.5M17 13.5V17h-3.5M6.5 17H3v-3.5M6.5 6.5h4.5v4.5H6.5zM9 9h4.5v4.5H9z",
  ungroup: "M3.5 3.5h6v6h-6zM10.5 10.5h6v6h-6z",
  presentation: "M2.5 3.5h15v10h-15zM10 13.5V17M6.5 17h7",
} as const;

export type IconName = keyof typeof ICONS;

/** Creates an icon that's as tall as the text around it, in the text's color. */
export function createIcon(name: IconName): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}
