import type { TimelinePart } from "./Timeline";

/** How far the pointer has to move, in pixels, for pressing it to be dragging rather than a click */
const DRAG_THRESHOLD = 3;
/** Times are rounded to this when they're dragged, in milliseconds. */
export const TIME_STEP = 50;
/** How close to something, in pixels, a dragged time has to be to snap to it. */
export const SNAP_DISTANCE = 8;

interface PointerHandlers {
  /** Called with how far the pointer has moved, once it's moved far enough to be dragging */
  readonly onMove: (x: number, y: number) => void;
  readonly onFinish: (hasMoved: boolean) => void;
  readonly onCancel: () => void;
}

/** Follows how far the pointer has moved since it was pressed on an element, until it's let go. */
export function followPointer(
  { clientX, clientY, pointerId }: PointerEvent,
  element: HTMLElement,
  { onCancel, onFinish, onMove }: PointerHandlers,
): void {
  const controller = new AbortController();
  const { signal } = controller;
  let hasMoved = false;
  element.setPointerCapture(pointerId);
  element.addEventListener(
    "pointermove",
    (event) => {
      const x = event.clientX - clientX;
      const y = event.clientY - clientY;
      hasMoved ||= Math.max(Math.abs(x), Math.abs(y)) > DRAG_THRESHOLD;
      if (hasMoved) {
        onMove(x, y);
      }
    },
    { signal },
  );
  const finish = (callback: () => void) => () => {
    controller.abort();
    callback();
  };
  element.addEventListener(
    "pointerup",
    finish(() => onFinish(hasMoved)),
    { signal },
  );
  element.addEventListener("pointercancel", finish(onCancel), { signal });
}

/** Returns the nearest of some times to a time if it's within a distance of it, or else null. */
export function snapTime(
  time: number,
  targets: readonly number[],
  distance: number,
): number | null {
  const nearest = targets.reduce(
    (best, target) => (Math.abs(target - time) < Math.abs(best - time) ? target : best),
    Infinity,
  );
  return Math.abs(nearest - time) <= distance ? nearest : null;
}

/** Which part of a build starts or ends at a time. */
export interface KeyTime {
  readonly index: number;
  readonly isStart: boolean;
}

/**
 * Returns the times where parts of a build start and end, to the millisecond, along with which
 * parts do. Pauses don't count, since nothing happens in them.
 */
export function getKeyTimes(parts: readonly TimelinePart[]): Map<number, KeyTime[]> {
  const keyTimes = new Map<number, KeyTime[]>();
  const add = (time: number, index: number, isStart: boolean) => {
    const key = Math.round(time);
    keyTimes.set(key, [...(keyTimes.get(key) ?? []), { index, isStart }]);
  };
  parts.forEach(({ end, kind, start }, index) => {
    if (kind !== "pause") {
      add(start, index, true);
      if (end !== start) {
        add(end, index, false);
      }
    }
  });
  return keyTimes;
}

/** A build or part of one that's being dragged to another place. */
export interface Dragged {
  readonly type: "build" | "part";
  readonly index: number;
}

/** What dropping something on an element would do. */
export interface DropTarget {
  readonly className: string;
  readonly onDrop: () => void;
}

/** Dragging builds and their parts to other places in the timeline. */
export class TimelineDragging {
  private dragged: Dragged | null = null;

  constructor(
    /** Shows what kind of thing is being dragged */
    private readonly container: HTMLElement,
  ) {}

  addDragging(element: HTMLElement, dragged: Dragged, text: string): void {
    element.addEventListener("dragstart", (event) => {
      this.dragged = dragged;
      this.container.classList.toggle("dragging-part", dragged.type === "part");
      event.dataTransfer?.setData("text/plain", text);
    });
    element.addEventListener("dragend", () => {
      this.dragged = null;
      this.container.classList.remove("dragging-part");
    });
  }

  /** Lets something be dropped on an element, if `getTarget` says what that would do. */
  addDropping(element: HTMLElement, getTarget: (dragged: Dragged) => DropTarget | null): void {
    let className: string | null = null;
    const show = (newClassName: string | null) => {
      element.classList.remove(...(className === null ? [] : [className]));
      element.classList.add(...(newClassName === null ? [] : [newClassName]));
      className = newClassName;
    };
    element.addEventListener("dragover", (event) => {
      const target = this.dragged && getTarget(this.dragged);
      if (target) {
        event.preventDefault();
        show(target.className);
      }
    });
    element.addEventListener("dragleave", (event) => {
      if (!element.contains(event.relatedTarget as Node | null)) {
        show(null);
      }
    });
    element.addEventListener("drop", (event) => {
      event.preventDefault();
      show(null);
      (this.dragged && getTarget(this.dragged))?.onDrop();
    });
  }
}
