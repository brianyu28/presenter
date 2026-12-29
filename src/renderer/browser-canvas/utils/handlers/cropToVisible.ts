import { BoundingBox } from "../../../../types/BoundingBox";
import { Affine, invert, transformBox } from "../../../../utils/layout/affine";
import { intersect } from "../../../../utils/layout/intersect";
import { isOverlapping } from "../../../../utils/layout/isOverlapping";

/**
 * Returns the part of a box that can be seen, or `null` if none of it can. `visibleBox` is on the
 * slide, and `toSlide` goes there from the coordinates that the box is in.
 */
export function cropToVisible(
  box: BoundingBox,
  toSlide: Affine,
  visibleBox: BoundingBox,
): BoundingBox | null {
  const inverse = invert(toSlide);
  const visible = inverse && transformBox(inverse, visibleBox);
  return visible !== null && isOverlapping(box, visible) ? intersect(box, visible) : null;
}
