import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import type { Bounds } from "./hitTesting";
import type { Gap, Guide } from "./snapping";

/** Shows what something that's being dragged lines up with, and how far it is from what's near. */
export class DragGuides {
  private readonly guideElements: HTMLElement[] = [];
  private readonly gapElements: HTMLElement[] = [];

  constructor(private readonly editor: Editor) {}

  show(guides: Guide[], gaps: Gap[]): void {
    this.showEach(
      guides,
      this.guideElements,
      () => createElement("div", { className: "guide" }),
      ({ axis, end, position, start }) =>
        axis === "x"
          ? { x: position, y: start, width: 0, height: end - start }
          : { x: start, y: position, width: end - start, height: 0 },
      (element, { axis }) => element.classList.toggle("vertical", axis === "x"),
    );
    this.showEach(
      gaps,
      this.gapElements,
      () => createElement("div", { className: "gap" }, [createElement("span")]),
      ({ axis, end, position, start }) =>
        axis === "x"
          ? { x: start, y: position, width: end - start, height: 0 }
          : { x: position, y: start, width: 0, height: end - start },
      (element, { axis, end, start }) => {
        element.classList.toggle("horizontal", axis === "x");
        element.firstElementChild!.textContent = String(Math.round(end - start));
      },
    );
  }

  hide(): void {
    this.show([], []);
  }

  /** Shows an element for each item, using the same ones again and hiding any that are left over. */
  private showEach<T>(
    items: T[],
    elements: HTMLElement[],
    create: () => HTMLElement,
    getBounds: (item: T) => Bounds,
    update: (element: HTMLElement, item: T) => void,
  ): void {
    while (elements.length < items.length) {
      const element = create();
      this.editor.overlay.element.append(element);
      elements.push(element);
    }
    for (const [index, element] of elements.entries()) {
      const item = items[index];
      const bounds =
        item === undefined ? null : this.editor.stage.getOverlayBounds(getBounds(item));
      element.hidden = bounds === null;
      if (item !== undefined && bounds !== null) {
        element.style.left = `${bounds.x}px`;
        element.style.top = `${bounds.y}px`;
        // Their thickness is in the styles
        element.style.width = bounds.width === 0 ? "" : `${bounds.width}px`;
        element.style.height = bounds.height === 0 ? "" : `${bounds.height}px`;
        update(element, item);
      }
    }
  }
}
