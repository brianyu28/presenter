import { BoundingBox } from "../../types/BoundingBox";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";

/** Returns the smallest box around some boxes, or `null` if there are none. */
export function getUnion(boxes: readonly (BoundingBox | null)[]): BoundingBox | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    if (box === null) {
      continue;
    }
    left = Math.min(left, box.origin.x);
    top = Math.min(top, box.origin.y);
    right = Math.max(right, box.origin.x + box.size.width);
    bottom = Math.max(bottom, box.origin.y + box.size.height);
  }
  if (left === Infinity) {
    return null;
  }
  return BoundingBox({
    origin: Position({ x: left, y: top }),
    size: Size({ width: right - left, height: bottom - top }),
  });
}
