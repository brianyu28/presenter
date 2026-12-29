import { BoundingBox } from "../../types/BoundingBox";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";

/** Returns the box that two boxes share, which has no size if they don't. */
export function intersect(first: BoundingBox, second: BoundingBox): BoundingBox {
  const x = Math.max(first.origin.x, second.origin.x);
  const y = Math.max(first.origin.y, second.origin.y);
  const right = Math.min(first.origin.x + first.size.width, second.origin.x + second.size.width);
  const bottom = Math.min(first.origin.y + first.size.height, second.origin.y + second.size.height);
  return BoundingBox({
    origin: Position({ x, y }),
    size: Size({ width: Math.max(0, right - x), height: Math.max(0, bottom - y) }),
  });
}
