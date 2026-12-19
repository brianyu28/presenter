import { Presentation } from "../types/Presentation";
import { Slide } from "../types/Slide";

/** Creates the panel that shows the current build's speaker notes. */
export function createNotesElement(doc: Document): {
  readonly container: HTMLDivElement;
  readonly content: HTMLDivElement;
} {
  const container = doc.createElement("div");
  container.style.display = "flex";
  container.style.flex = "0 1 180px";
  container.style.flexDirection = "column";
  container.style.minHeight = "100px";
  container.style.maxHeight = "30vh";
  container.style.overflow = "hidden";
  container.style.backgroundColor = "#ffffff";
  container.style.border = "1px solid #e5e7eb";
  container.style.borderRadius = "6px";
  container.style.boxShadow = "0 1px 2px rgba(15, 23, 42, 0.06)";

  const title = doc.createElement("div");
  title.textContent = "Notes";
  title.style.padding = "10px 12px 6px";
  title.style.fontSize = "12px";
  title.style.fontWeight = "700";
  title.style.textTransform = "uppercase";
  title.style.color = "#6b7280";

  const content = doc.createElement("div");
  content.style.flex = "1 1 auto";
  content.style.minHeight = "0";
  content.style.overflowY = "auto";
  content.style.padding = "4px 12px 12px";
  content.style.fontSize = "16px";
  content.style.lineHeight = "1.5";
  content.style.whiteSpace = "pre-wrap";

  container.appendChild(title);
  container.appendChild(content);

  return { container, content };
}

/** Creates an entry in the list of slides. */
export function createSlideElement(
  doc: Document,
  slide: Slide,
  slideIndex: number,
): HTMLDivElement {
  const slideElement = doc.createElement("div");
  slideElement.style.display = "flex";
  slideElement.style.alignItems = "center";
  slideElement.style.gap = "10px";
  slideElement.style.padding = "8px 10px";
  slideElement.style.backgroundColor = "#ffffff";
  slideElement.style.border = "1px solid #e5e7eb";
  slideElement.style.borderRadius = "6px";
  slideElement.style.boxShadow = "0 1px 2px rgba(15, 23, 42, 0.06)";
  slideElement.style.fontSize = "14px";
  slideElement.style.lineHeight = "1";
  slideElement.style.userSelect = "none";

  const countElement = doc.createElement("div");
  countElement.textContent = `${slideIndex + 1}`;
  countElement.style.minWidth = "24px";
  countElement.style.fontWeight = "700";
  countElement.style.color = "#6b7280";

  const titleElement = doc.createElement("div");
  titleElement.textContent = slide.title.length > 0 ? slide.title : `Slide ${slideIndex + 1}`;
  titleElement.style.overflow = "hidden";
  titleElement.style.textOverflow = "ellipsis";
  titleElement.style.whiteSpace = "nowrap";

  slideElement.appendChild(countElement);
  slideElement.appendChild(titleElement);

  return slideElement;
}

/** Creates a preview of a build, which resizes to fit the space it's given. */
export function createPreviewElement(
  win: Window,
  title: string,
  presentation: Presentation,
  onResize: () => void,
) {
  const doc = win.document;
  const container = doc.createElement("div");
  container.style.display = "flex";
  container.style.alignItems = "center";
  container.style.flexDirection = "column";
  container.style.minHeight = "0";
  container.style.minWidth = "0";

  const titleElement = doc.createElement("div");
  titleElement.textContent = title;
  titleElement.style.marginBottom = "4px";
  titleElement.style.fontSize = "12px";
  titleElement.style.fontWeight = "700";
  titleElement.style.textAlign = "center";
  titleElement.style.textTransform = "uppercase";
  titleElement.style.color = "#6b7280";

  const label = doc.createElement("div");
  label.style.marginBottom = "6px";
  label.style.fontSize = "14px";
  label.style.fontWeight = "600";
  label.style.textAlign = "center";

  const frame = doc.createElement("div");
  frame.style.flex = "1 1 auto";
  frame.style.display = "flex";
  frame.style.alignItems = "flex-start";
  frame.style.justifyContent = "center";
  frame.style.minHeight = "0";
  frame.style.width = "100%";
  frame.style.overflow = "hidden";

  const canvas = doc.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.width = "0";
  canvas.style.height = "0";

  function resize() {
    const frameWidth = frame.clientWidth;
    const frameHeight = frame.clientHeight;
    if (frameWidth <= 0 || frameHeight <= 0) {
      return;
    }

    const aspectRatio = presentation.size.width / presentation.size.height;
    const width = Math.min(frameWidth, frameHeight * aspectRatio);
    const height = width / aspectRatio;
    const cssWidth = `${width}px`;
    if (canvas.style.width === cssWidth) {
      return;
    }
    canvas.style.width = cssWidth;
    canvas.style.height = `${height}px`;
    onResize();
  }

  const ResizeObserverCtor = doc.defaultView?.ResizeObserver;
  if (ResizeObserverCtor !== undefined) {
    new ResizeObserverCtor(resize).observe(frame);
  }
  win.addEventListener("resize", resize);

  frame.appendChild(canvas);
  container.appendChild(titleElement);
  container.appendChild(label);
  container.appendChild(frame);

  return { container, label, canvas, resize };
}

/** Creates a checkbox that shows or hides another element. */
export function createToggleElement(
  doc: Document,
  label: string,
  target: HTMLElement,
  checked: boolean,
): { readonly element: HTMLLabelElement; readonly input: HTMLInputElement } {
  const visibleDisplay = target.style.display || "block";
  const toggle = doc.createElement("label");
  toggle.style.display = "inline-flex";
  toggle.style.alignItems = "center";
  toggle.style.gap = "6px";
  toggle.style.userSelect = "none";

  const checkbox = doc.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = checked;
  target.style.display = checked ? visibleDisplay : "none";
  checkbox.addEventListener("change", () => {
    target.style.display = checkbox.checked ? visibleDisplay : "none";
    // Otherwise the checkbox keeps focus, and keys are taken as typing in it rather than shortcuts
    checkbox.blur();
  });

  toggle.appendChild(checkbox);
  toggle.appendChild(doc.createTextNode(label));

  return { element: toggle, input: checkbox };
}
