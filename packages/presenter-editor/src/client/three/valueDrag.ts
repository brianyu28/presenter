import type { SlideObject } from "presenter";

import type { Point } from "../canvas/hitTesting";
import type { Editor } from "../editor";

/** How much less a value changes for the same movement while holding Option */
export const FINE_FACTOR = 0.1;

/**
 * Works out new values as the pointer moves, from where it is now and where it was last, along with
 * the keys that are held down, like Option for finer changes.
 */
export type GetDraggedValues = (
  pointer: Point,
  previous: Point,
  event: PointerEvent,
) => Record<string, number>;

/**
 * Follows the pointer from when it's pressed until it's let go, changing an object's properties: it
 * previews them while dragging, and then saves them as a single edit, which becomes an animation
 * when the slide has moved on from where the object starts, like any other change to it. Escape
 * cancels.
 */
export function dragValues(
  editor: Editor,
  event: PointerEvent,
  object: SlideObject,
  getValues: GetDraggedValues,
  onEnd?: () => void,
): void {
  const { preview, propertyEdits, source } = editor;
  const start = source.getEditedState(object);
  let values: Record<string, number> = {};
  let previous: Point = { x: event.clientX, y: event.clientY };
  const listeners = new AbortController();
  const { signal } = listeners;
  const finish = (isCancelled: boolean) => {
    listeners.abort();
    onEnd?.();
    document.body.classList.remove("three-dragging");
    const isChanged = Object.entries(values).some(([key, value]) => value !== start[key]);
    if (isCancelled || !isChanged) {
      preview.clear();
    } else {
      propertyEdits.change(values);
    }
  };
  document.body.classList.add("three-dragging");
  window.addEventListener(
    "pointermove",
    (moveEvent) => {
      const pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
      values = getValues(pointer, previous, moveEvent);
      previous = pointer;
      preview.show({ object, values });
    },
    { signal },
  );
  window.addEventListener("pointerup", () => finish(false), { signal });
  window.addEventListener("pointercancel", () => finish(true), { signal });
  window.addEventListener(
    "keydown",
    (keyEvent) => {
      if (keyEvent.key === "Escape") {
        keyEvent.stopPropagation();
        finish(true);
      }
    },
    { signal, capture: true },
  );
}

/** Rounds a value to a number of decimal places, which is one more while making fine changes. */
export function roundValue(value: number, places: number, isFine: boolean): number {
  return Number(value.toFixed(isFine ? places + 1 : places));
}
