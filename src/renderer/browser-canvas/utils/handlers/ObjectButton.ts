import { BoundingBox } from "../../../../types/BoundingBox";
import { ObjectEvent } from "../../../../types/ObjectEvent";
import { ObjectType } from "../../../../types/ObjectType";
import { Position } from "../../../../types/Position";
import { SlideObject } from "../../../../types/SlideObject";
import {
  Affine,
  IDENTITY,
  invert,
  multiply,
  transformPoint,
} from "../../../../utils/layout/affine";
import { variableStore } from "../../../../variables/variableStore";
import type { WebViewActions } from "../webViews/LiveWebView";

/** What objects' handlers can do to the presentation, and need to know about it. */
export interface HandlerActions extends WebViewActions {
  /** Whether a build is playing, which clicks and drags wait for. */
  readonly isPlaying: () => boolean;
  /** Goes up whenever a variable is changed by hand. */
  readonly getVersion: () => number;
}

interface Press {
  readonly pointerId: number;
  readonly start: Position;
  /** From the pointer to the object's center, where it was picked up. */
  readonly toCenter: Position;
  hasMoved: boolean;
}

/** How far the pointer moves before a press is a drag rather than a click, in CSS pixels. */
const DRAG_DISTANCE = 3;

/**
 * How far an arrow key moves an object, in the slide's pixels. If that changes nothing, like for a
 * variable with a larger `step`, it goes farther, up to a limit.
 */
const NUDGE_DISTANCE = 4;
const MAX_NUDGES = 500;
const NUDGES: Readonly<Record<string, readonly [x: number, y: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** An invisible button over an object or link, which calls the handlers or opens the link. */
export class ObjectButton {
  readonly element: HTMLElement;
  private object: SlideObject | null = null;
  /** The object's center, in the coordinates that it's in */
  private center = Position({ x: 0, y: 0 });
  private fromSlide: Affine = IDENTITY;
  private press: Press | null = null;
  private wasDragged = false;

  constructor(
    /** Web addresses have real links, so that they can be copied or opened in another window */
    type: "a" | "button",
    private readonly actions: HandlerActions,
    /** Returns where a pointer is on the slide. */
    private readonly locate: (event: MouseEvent) => Position,
  ) {
    this.element = document.createElement(type);
    const { element } = this;
    if (element instanceof HTMLButtonElement) {
      element.type = "button";
    } else {
      Object.assign(element, { rel: "noopener", target: "_blank" });
    }
    // Pressing it doesn't take the keyboard, so that arrow keys still change slides
    element.addEventListener("mousedown", (event) => event.preventDefault());
    element.addEventListener("pointerdown", (event) => this.handlePointerDown(event));
    element.addEventListener("pointermove", (event) => this.handlePointerMove(event));
    element.addEventListener("lostpointercapture", () => (this.press = null));
    element.addEventListener("click", (event) => this.handleClick(event));
    element.addEventListener("keydown", (event) => this.handleKeyDown(event));
  }

  /** Moves the button to where its object is now, and changes what it does to match. */
  update(
    object: SlideObject,
    /** The box that it's drawn in, and how that's turned and scaled */
    { box: { origin, size }, transform }: { box: BoundingBox; transform: Affine },
    /** From the coordinates that it's drawn with to the slide's */
    toSlide: Affine,
    /** The least that it can be across and down, in the slide's pixels */
    minSize: number,
    name: string,
  ): void {
    const { element } = this;
    this.object = object;
    const [x, y] = [origin.x + size.width / 2, origin.y + size.height / 2];
    this.center = transformPoint(transform, Position({ x, y }));
    // Handlers get positions in the coordinates that the object is in, to put it there
    this.fromSlide = multiply(transform, invert(toSlide) ?? IDENTITY);

    const [a, b, c, d] = toSlide;
    const width = Math.max(size.width, minSize / Math.hypot(a, b));
    const height = Math.max(size.height, minSize / Math.hypot(c, d));
    const matrix = multiply(toSlide, [1, 0, 0, 1, x - width / 2, y - height / 2]);
    Object.assign(element.style, {
      width: `${width}px`,
      height: `${height}px`,
      borderRadius: object.objectType === ObjectType.CIRCLE ? "50%" : "",
      transform: `matrix(${matrix.join(", ")})`,
    });
    const link = object.link ?? null;
    if (typeof link === "string" && element.getAttribute("href") !== link) {
      element.setAttribute("href", link);
    }
    element.role = link !== null && typeof link !== "string" ? "link" : null;
    element.toggleAttribute("data-drags", object.onDrag != null);
    if (element.getAttribute("aria-label") !== name) {
      element.setAttribute("aria-label", name);
      // One with an empty name is only for a pointer
      element.tabIndex = name === "" ? -1 : 0;
      element.ariaHidden = name === "" ? "true" : null;
    }
  }

  remove(): void {
    if (this.element === document.activeElement) {
      this.actions.focus();
    }
    this.element.remove();
  }

  private handlePointerDown(event: PointerEvent): void {
    // Unless Tab got to a button before, arrow keys change slides already
    const { activeElement } = document;
    if (this.element.parentElement?.contains(activeElement)) {
      (activeElement as HTMLElement).blur();
    }
    this.actions.focus();
    this.wasDragged = false;
    if (event.button !== 0 || !event.isPrimary || !this.object?.onDrag) {
      return;
    }
    const start = this.getPoint(event);
    this.element.setPointerCapture(event.pointerId);
    this.press = {
      pointerId: event.pointerId,
      start: Position({ x: event.clientX, y: event.clientY }),
      toCenter: Position({ x: this.center.x - start.x, y: this.center.y - start.y }),
      hasMoved: false,
    };
  }

  private handlePointerMove(event: PointerEvent): void {
    const { press } = this;
    if (press === null || event.pointerId !== press.pointerId) {
      return;
    }
    if (this.actions.isPlaying()) {
      this.press = null;
      return;
    }
    press.hasMoved ||=
      Math.hypot(event.clientX - press.start.x, event.clientY - press.start.y) >= DRAG_DISTANCE;
    if (press.hasMoved) {
      this.wasDragged = true;
      const { x, y } = this.getPoint(event);
      const center = Position({ x: x + press.toCenter.x, y: y + press.toCenter.y });
      this.drag(Position({ x, y }), center);
    }
  }

  private handleClick(event: MouseEvent): void {
    // A click from the keyboard has no position
    const isPointer = event.detail > 0;
    if (isPointer && this.wasDragged) {
      event.preventDefault();
      return;
    }
    const { link, onClick } = this.object ?? {};
    if (!this.actions.isPlaying()) {
      const point = isPointer ? this.getPoint(event) : this.center;
      onClick?.(this.createEvent(point, this.center));
    }
    if (link != null && typeof link !== "string") {
      this.actions.goTo(link.slide, link.build);
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      this.element.blur();
      this.actions.focus();
      return;
    }
    const direction = NUDGES[event.key];
    if (direction === undefined || !this.object?.onDrag || this.actions.isPlaying()) {
      return;
    }
    event.preventDefault();
    const version = this.actions.getVersion();
    const distance = NUDGE_DISTANCE * (event.shiftKey ? 10 : 1);
    for (let i = 1; i <= MAX_NUDGES && this.actions.getVersion() === version; i++) {
      const [x, y] = direction.map((value) => value * distance * i) as [number, number];
      const center = Position({ x: this.center.x + x, y: this.center.y + y });
      this.drag(center, center);
    }
  }

  private drag(point: Position, center: Position): void {
    const { changeDuration } = variableStore;
    variableStore.changeDuration = 0;
    try {
      this.object?.onDrag?.(this.createEvent(point, center));
    } finally {
      variableStore.changeDuration = changeDuration;
    }
  }

  /** Returns where a pointer is, in the coordinates that the object is in. */
  private getPoint(event: MouseEvent): Position {
    return transformPoint(this.fromSlide, this.locate(event));
  }

  private createEvent({ x, y }: Position, center: Position): ObjectEvent {
    const { goTo, next, previous } = this.actions;
    return { x, y, centerX: center.x, centerY: center.y, goTo, next, previous };
  }
}
