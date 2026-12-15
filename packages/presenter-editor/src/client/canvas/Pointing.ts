import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import type { Bounds, Point } from "./hitTesting";

/** Part of a slide. */
interface Area {
  readonly slideIndex: number;
  readonly bounds: Bounds;
}

/** The smallest that an area can be, since a click instead of a drag points to nothing. */
const MINIMUM_SIZE = 8;

/** Points to part of the slide by dragging a box around it, to ask an agent about. */
export class Pointing {
  readonly areaBox = createElement("div", { className: "area-box", hidden: true });
  area: Area | null = null;
  /** Whether dragging on the slide draws a box, instead of moving objects */
  isActive = false;
  /** Where dragging out an area started, while it's being dragged */
  private start: Point | null = null;

  constructor(private readonly editor: Editor) {}

  setActive(isActive: boolean): void {
    const { agents, messages, overlay } = this.editor;
    this.isActive = isActive;
    this.start = null;
    overlay.element.classList.toggle("pointing", isActive);
    if (isActive) {
      overlay.showHover(null);
      messages.showMessage(
        "Drag a box around the part of the slide to ask about. Press Escape to stop.",
      );
    } else {
      messages.hideMessage();
    }
    agents.updateComposer();
  }

  startArea(point: Point): void {
    this.start = point;
  }

  resizeArea(point: Point): void {
    const { position, session } = this.editor;
    if (this.start !== null && session !== null) {
      const bounds = getBoundsBetween(this.start, point, session.presentation.size);
      this.area = { slideIndex: position.slideIndex, bounds };
      this.showArea();
    }
  }

  finishArea(): void {
    if (this.start === null) {
      return;
    }
    const bounds = this.area?.bounds;
    const isLargeEnough =
      bounds !== undefined && bounds.width > MINIMUM_SIZE && bounds.height > MINIMUM_SIZE;
    this.setArea(isLargeEnough ? this.area : null);
    this.setActive(false);
    this.editor.agents.pointingComposer.focus();
  }

  setArea(area: Area | null): void {
    this.area = area;
    this.showArea();
    this.editor.agents.updateComposer();
  }

  /** Outlines the area that's pointed to, if it's on this slide. */
  showArea(): void {
    const { area } = this;
    const isShown = area !== null && area.slideIndex === this.editor.position.slideIndex;
    this.editor.overlay.place(this.areaBox, isShown ? area.bounds : null);
  }

  /** Describes the area that's pointed to, like "x 120 to 840, y 300 to 560". */
  getAreaText(): string | null {
    if (this.area === null) {
      return null;
    }
    const { bounds, slideIndex } = this.area;
    const [left, top, right, bottom] = [
      bounds.x,
      bounds.y,
      bounds.x + bounds.width,
      bounds.y + bounds.height,
    ].map(Math.round);
    return `Slide ${slideIndex + 1}, x ${left} to ${right}, y ${top} to ${bottom}`;
  }
}

/** Returns the box between two corners, inside the slide. */
function getBoundsBetween(a: Point, b: Point, size: { width: number; height: number }): Bounds {
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  const x1 = clamp(Math.min(a.x, b.x), size.width);
  const x2 = clamp(Math.max(a.x, b.x), size.width);
  const y1 = clamp(Math.min(a.y, b.y), size.height);
  const y2 = clamp(Math.max(a.y, b.y), size.height);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
