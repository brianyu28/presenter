import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { getObjectKind } from "../session/objectKinds";
import type { Bounds } from "./hitTesting";
import { ThreeHandles } from "../three/ThreeHandles";
import { measureScene, measureThree, ThreeMeasurement } from "../three/measuring";
import { isPlacedInThree } from "../three/threeApi";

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
  /** Arrows and rings for moving and turning objects in 3D scenes */
  private readonly threeHandles: ThreeHandles;

  constructor(private readonly editor: Editor) {
    const { ghost, pointerInput, pointing } = editor;
    this.threeHandles = new ThreeHandles(editor);
    this.element = createElement("div", { className: "overlay" }, [
      pointing.areaBox,
      pointerInput.selectionBox,
      ghost.box,
      ghost.path,
      this.hoverOutline,
      this.outline,
      this.threeHandles.element,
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
      this.threeHandles.hide();
      return;
    }
    // What's selected is where it starts, if that's what changes to it go to
    const start = build.isChangingStart ? ghost.getStart() : null;
    // An object in a 3D scene is measured once, for both its outline and its handles
    const main = selection.main?.object ?? null;
    const measured =
      main !== null && isPlacedInThree(main) ? measureThree(this.editor, main) : null;
    this.outlineSelection(
      main && (start ?? this.getBounds(main, measured)),
      selection.getExtras().map(({ object }) => this.getBounds(object)),
    );
    ghost.update();
    pointing.showArea();
    this.threeHandles.update(measured);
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
    this.threeHandles.hide();
  }

  /** Puts an element over part of the canvas, or hides it. */
  place(element: HTMLElement, bounds: Bounds | null): void {
    const overlayBounds = bounds && this.editor.stage.getOverlayBounds(bounds);
    element.hidden = overlayBounds === null;
    if (overlayBounds !== null) {
      // An outline at the edge of the overlay would be cut off, so it goes inside instead
      const { clientHeight, clientWidth } = this.element;
      element.classList.toggle(
        "inset",
        overlayBounds.x < 2 ||
          overlayBounds.y < 2 ||
          overlayBounds.x + overlayBounds.width > clientWidth - 2 ||
          overlayBounds.y + overlayBounds.height > clientHeight - 2,
      );
      element.style.left = `${overlayBounds.x}px`;
      element.style.top = `${overlayBounds.y}px`;
      element.style.width = `${overlayBounds.width}px`;
      element.style.height = `${overlayBounds.height}px`;
    }
  }

  private getBounds(object: SlideObject, measured?: ThreeMeasurement | null): Bounds | null {
    // Objects in 3D scenes aren't drawn on their own, so they're measured in the scene instead
    return (
      // A scene's edges matter even where nothing's drawn, since that's where its objects can go
      measureScene(this.editor, object) ??
      this.editor.session?.hitTester.getBounds(object) ??
      (measured === undefined ? measureThree(this.editor, object) : measured)?.bounds ??
      null
    );
  }

  private updateHandles(bounds: Bounds): void {
    const { selection, source, stage } = this.editor;
    const object = selection.main && source.getCurrentObject(selection.main.object);
    const drawing = selection.main && stage.getDrawing(selection.main.object);
    if (object === null || !drawing) {
      return;
    }
    const { args, transform } = drawing;
    const scale = stage.getCanvasScale();
    const size = Math.min(bounds.width, bounds.height) * scale;
    const isLine = "startX" in object;
    this.outline.classList.toggle("line", isLine);
    // Sides and corners of something in a turned group aren't the outline's, so only a line's ends
    // can be dragged then
    const isTurned = Math.abs(transform.b) > 1e-9 || Math.abs(transform.c) > 1e-9;
    const handles = (getObjectKind(object).getHandles?.(object) ?? [])
      .filter((handle) => !isTurned || handle === "start" || handle === "end")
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
          // A line that's attached to other objects is drawn at where they are
          const values = args.object as unknown as Record<string, number>;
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
