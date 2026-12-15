/** Which side of an item something is dropped on, when reordering a list by dragging. */
export type DropSide = "before" | "after";

/** Returns which half of an element the pointer is over, along the way that its list runs. */
export function getDropSide(
  { clientX, clientY }: Pick<DragEvent, "clientX" | "clientY">,
  element: Element,
  axis: "x" | "y",
): DropSide {
  const { height, left, top, width } = element.getBoundingClientRect();
  const isAfter = axis === "x" ? clientX > left + width / 2 : clientY > top + height / 2;
  return isAfter ? "after" : "before";
}

/**
 * Returns where an item ends up in its list, once it's taken out of its place and dropped on one
 * side of another item.
 */
export function getDropIndex(from: number, target: number, side: DropSide): number {
  return target + (side === "after" ? 1 : 0) - (from < target ? 1 : 0);
}

/** Shows where something would be dropped, as a line on one side of one item at a time. */
export class DropMarker {
  private element: Element | null = null;

  show(element: Element | null, side: DropSide = "before"): void {
    this.element?.classList.remove("drop-before", "drop-after");
    this.element = element;
    element?.classList.add(side === "after" ? "drop-after" : "drop-before");
  }
}
