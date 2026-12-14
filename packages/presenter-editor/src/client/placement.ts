import type { Bounds } from "./hitTesting";

/** How much of a side something has to cover to count as covering all of it. */
const MINIMUM_COVERAGE = 0.95;
/** The most of a slide that something can cover while still leaving space next to it. */
const MAXIMUM_SIZE = 0.6;

/** Returns the part of a slide that's left after taking away any strips along its edges. */
export function getAvailableArea(
  size: { readonly width: number; readonly height: number },
  backgrounds: Bounds[],
): Bounds {
  let [left, top, right, bottom] = [0, 0, size.width, size.height];
  for (const { height, width, x, y } of backgrounds) {
    if (height >= size.height * MINIMUM_COVERAGE && width <= size.width * MAXIMUM_SIZE) {
      if (x <= left) {
        left = Math.max(left, x + width);
      } else if (x + width >= right * MINIMUM_COVERAGE) {
        right = Math.min(right, x);
      }
    } else if (width >= size.width * MINIMUM_COVERAGE && height <= size.height * MAXIMUM_SIZE) {
      if (y <= top) {
        top = Math.max(top, y + height);
      } else if (y + height >= bottom * MINIMUM_COVERAGE) {
        bottom = Math.min(bottom, y);
      }
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
