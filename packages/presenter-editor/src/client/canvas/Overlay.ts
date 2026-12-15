import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { getHandles } from "./handles";
import type { Bounds } from "./hitTesting";

/** The smallest that an object can be on the screen and still have handles on every side. */
const MINIMUM_SIZE_FOR_HANDLES = 28;

/** What's on top of the slide, which shows what's selected and is what the pointer interacts with. */
export class Overlay {
  readonly element: HTMLElement;
  private readonly outline = createElement("div", { className: "outline", hidden: true });
  private readonly hoverOutline = createElement("div", {
    className: "outline hover",
    hidden: true,
  });
  /** Outlines for the other objects that are selected */
  private readonly extraOutlines: HTMLElement[] = [];

  private readonly handleElements = new Map<string, HTMLElement>();

  constructor(private readonly editor: Editor) {
    const { ghost, pointerInput, pointing } = editor;
    this.element = createElement("div", { className: "overlay" }, [
      pointing.areaBox,
      pointerInput.selectionBox,
      ghost.box,
      ghost.path,
      this.hoverOutline,
      this.outline,
    ]);
  }

  showHover(object: SlideObject | null): void {
    this.place(this.hoverOutline, object && this.getBounds(object));
  }

  /** Outlines what's selected, along with anything else that's about it. */
  showSelection(): void {
    const { build, ghost, playback, pointing, selection } = this.editor;
    this.outline.classList.toggle("animating", build.changedAnimation !== null);
    if (playback.isPlaying) {
      this.outline.hidden = true;
      return;
    }
    // What's selected is where it starts, if that's what changes to it go to
    const start = build.isChangingStart ? ghost.getStart() : null;
    this.outlineSelection(
      selection.main && (start ?? this.getBounds(selection.main.object)),
      selection.getExtras().map(({ object }) => this.getBounds(object)),
    );
    ghost.update();
    pointing.showArea();
  }

  /** Puts outlines around boxes, for the main object and any others, like while they're dragged. */
  outlineSelection(bounds: Bounds | null, extraBounds: (Bounds | null)[]): void {
    this.place(this.outline, bounds);
    if (bounds !== null) {
      this.updateHandles(bounds);
    }
    while (this.extraOutlines.length < extraBounds.length) {
      const outline = createElement("div", { className: "outline extra" });
      this.element.append(outline);
      this.extraOutlines.push(outline);
    }
    this.extraOutlines.forEach((outline, index) => this.place(outline, extraBounds[index] ?? null));
  }

  hideSelection(): void {
    this.outlineSelection(null, []);
    this.showHover(null);
  }

  /** Puts an element over part of the canvas, or hides it. */
  place(element: HTMLElement, bounds: Bounds | null): void {
    const overlayBounds = bounds && this.editor.stage.getOverlayBounds(bounds);
    element.hidden = overlayBounds === null;
    if (overlayBounds !== null) {
      element.style.left = `${overlayBounds.x}px`;
      element.style.top = `${overlayBounds.y}px`;
      element.style.width = `${overlayBounds.width}px`;
      element.style.height = `${overlayBounds.height}px`;
    }
  }

  private getBounds(object: SlideObject): Bounds | null {
    return this.editor.session?.hitTester.getBounds(object) ?? null;
  }

  private updateHandles(bounds: Bounds): void {
    const { selection, source, stage } = this.editor;
    const object = selection.main && source.getCurrentObject(selection.main.object);
    const transform = selection.main && stage.getDrawing(selection.main.object)?.transform;
    if (object === null || !transform) {
      return;
    }
    const scale = stage.getCanvasScale();
    const size = Math.min(bounds.width, bounds.height) * scale;
    const isLine = "startX" in object;
    this.outline.classList.toggle("line", isLine);
    const handles = getHandles(object)
      // Handles would otherwise cover something small, so that it couldn't be moved
      .filter((handle) => isLine || size >= MINIMUM_SIZE_FOR_HANDLES || handle === "se")
      .map((handle) => {
        // These are placed every time anything moves, so the elements are kept for next time
        let element = this.handleElements.get(handle);
        if (element === undefined) {
          element = createElement("div", { className: `handle ${handle}` });
          element.dataset["handle"] = handle;
          this.handleElements.set(handle, element);
        }
        if (handle === "start" || handle === "end") {
          const values = object as unknown as Record<string, number>;
          const point = transform.transformPoint({
            x: values[`${handle}X`]!,
            y: values[`${handle}Y`]!,
          });
          element.style.left = `${(point.x - bounds.x) * scale}px`;
          element.style.top = `${(point.y - bounds.y) * scale}px`;
        }
        return element;
      });
    const current = [...this.outline.children];
    if (
      handles.length !== current.length ||
      handles.some((handle, index) => handle !== current[index])
    ) {
      this.outline.replaceChildren(...handles);
    }
  }
}
