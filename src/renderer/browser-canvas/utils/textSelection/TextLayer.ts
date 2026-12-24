import { Size } from "../../../../types/Size";
import { isInteractiveElement } from "../../../../utils/dom/isInteractiveElement";
import { createSlideLayer, fitSlideLayers } from "../slideLayers";
import { setupBlankSpaceSelection } from "./setupBlankSpaceSelection";
import { SelectableLine, SelectableUnit } from "./TextRecorder";

const LAYER_CLASS = "presenter-text";

const STYLES = `
.${LAYER_CLASS} > div {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  overflow-y: clip;
  white-space: pre;
  color: transparent;
  pointer-events: auto;
  user-select: text;
  -webkit-user-select: text;
  text-size-adjust: none;
  -webkit-text-size-adjust: none;
  text-indent: 0;
  text-transform: none;
  word-spacing: 0;
}
.${LAYER_CLASS} ::selection {
  color: transparent;
  background: rgba(64, 140, 255, 0.4);
}
`;

/**
 * Puts invisible text exactly over the text on a slide, since text on a canvas can't be selected.
 */
export class TextLayer {
  private readonly layer = createSlideLayer();
  /** What each element in the layer shows, as JSON, to only change the ones that differ */
  private shown: string[] = [];
  /** Lines to show once the slide isn't hidden, since text can't be measured until then */
  private waiting: readonly SelectableLine[] | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    /** Where text is copied from, which is the whole page if the presentation fills it */
    private readonly element: HTMLElement,
    container: HTMLElement,
    size: Size,
    signal: AbortSignal,
  ) {
    const { content, host } = this.layer;
    content.className = LAYER_CLASS;
    // Screen readers have a description of the slide instead
    host.setAttribute("aria-hidden", "true");
    host.setAttribute("translate", "no");

    const style = document.createElement("style");
    style.textContent = STYLES;
    host.append(style);
    canvas.after(host);

    const showWaiting = () => this.waiting && this.show(this.waiting);
    signal.addEventListener("abort", fitSlideLayers([this.layer], size, container, showWaiting));
    setupBlankSpaceSelection(element, canvas, content, signal);
    element.addEventListener("copy", (event) => this.copy(event), { signal });
  }

  /** Shows a slide's text. Text that was already there stays selected. */
  show(lines: readonly SelectableLine[]): void {
    const { content } = this.layer;
    const isHidden = content.offsetWidth === 0;
    this.waiting = isHidden ? lines : null;
    if (isHidden) {
      return;
    }
    const added: [HTMLElement, SelectableUnit][] = [];
    lines.forEach((line, index) => {
      const json = JSON.stringify([line.height, line.units, line.separator]);
      const element =
        (content.children[index] as HTMLElement | undefined) ??
        content.appendChild(document.createElement("div"));
      if (this.shown[index] !== json) {
        const units = line.units.map((unit): [HTMLElement, SelectableUnit] => [
          createUnitElement(unit),
          unit,
        ]);
        added.push(...units);
        element.style.lineHeight = `${line.height}px`;
        element.style.height = `${line.height}px`;
        const separator = document.createElement("span");
        separator.textContent = line.separator;
        // It's only there to be copied, so it isn't highlighted
        separator.style.fontSize = "0";
        element.replaceChildren(...units.map(([unitElement]) => unitElement), separator);
      }
      element.style.transform = `matrix(${line.transform.join(", ")})`;
      this.shown[index] = json;
    });
    while (content.children.length > lines.length) {
      content.lastElementChild?.remove();
    }
    this.shown.length = lines.length;
    fitWidths(added);
  }

  /** Takes the text away, along with any selection in it. */
  clear(): void {
    if (this.shown.length === 0) {
      return;
    }
    // Otherwise, the browser could select the next slide's text instead
    const selection = window.getSelection();
    if (this.layer.content.contains(selection?.anchorNode ?? null)) {
      selection?.removeAllRanges();
    }
    this.show([]);
  }

  /** Copies text without its style, which would paste it as invisible text. */
  private copy(event: ClipboardEvent): void {
    const { content } = this.layer;
    const selection = window.getSelection();
    if (
      this.shown.length === 0 ||
      selection === null ||
      selection.isCollapsed ||
      isInteractiveElement(event.target) ||
      !selection.containsNode(content, true)
    ) {
      return;
    }
    const range = selection.getRangeAt(0).cloneRange();
    if (!this.element.contains(range.commonAncestorContainer)) {
      return;
    }
    if (!content.contains(range.startContainer)) {
      range.setStartBefore(content);
    }
    if (!content.contains(range.endContainer)) {
      range.setEndAfter(content);
    }
    const text = range.cloneContents().textContent ?? "";
    event.clipboardData?.setData("text/plain", text.replace(/[\t\n]$/, ""));
    event.preventDefault();
  }
}

function createUnitElement(unit: SelectableUnit): HTMLElement {
  const element = document.createElement("span");
  element.textContent = unit.text;
  Object.assign(element.style, {
    font: unit.font,
    lineHeight: "inherit",
    letterSpacing: `${unit.letterSpacing}px`,
    textRendering: unit.hasLigatures ? "optimizeLegibility" : "optimizeSpeed",
  });
  return element;
}

/** Spaces out text that isn't as wide as on the canvas, since browsers can draw it differently there. */
function fitWidths(units: readonly [HTMLElement, SelectableUnit][]): void {
  // Measures everything first, so that the page is only laid out once
  const widths = units.map(([element]) => element.offsetWidth);
  units.forEach(([element, { letterSpacing, text, width }], index) => {
    const difference = width === null ? 0 : width - widths[index]!;
    if (Math.abs(difference) > 1 && text !== "") {
      element.style.letterSpacing = `${letterSpacing + difference / [...text].length}px`;
    }
  });
}
