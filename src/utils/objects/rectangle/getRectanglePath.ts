import { Rectangle } from "../../../objects/Rectangle";
import { UnifiedPath2D } from "../../../renderer/browser-canvas/types/UnifiedPath2D";
import { PathWithLength } from "../../../types/PathWithLength";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../layout/getBoundingBox";
import { clampCornerRadius } from "./clampCornerRadius";
import { getRoundedRectanglePath } from "./getRoundedRectanglePath";

export function getRectanglePath(
  rectangle: Rectangle,
  createPath: () => UnifiedPath2D,
): PathWithLength {
  const { origin, size } = getBoundingBox(
    Position({ x: rectangle.x, y: rectangle.y }),
    rectangle.anchor,
    Size({ width: rectangle.width, height: rectangle.height }),
  );

  const cornerRadius = clampCornerRadius(rectangle.cornerRadius, size);

  // Overshoot needed so that when path is drawn, the line caps cover the corners fully.
  // Limited to the straight part of the top edge, so that it never extends past a rounded corner.
  const overshoot = Math.min(rectangle.strokeWidth * 2, size.width - 2 * cornerRadius);

  if (cornerRadius > 0) {
    return getRoundedRectanglePath(origin, size, cornerRadius, createPath, overshoot);
  } else {
    const path = createPath();
    path.path.moveTo(origin.x, origin.y);
    path.path.lineTo(origin.x + size.width, origin.y);
    path.path.lineTo(origin.x + size.width, origin.y + size.height);
    path.path.lineTo(origin.x, origin.y + size.height);
    path.path.lineTo(origin.x, origin.y);
    path.path.lineTo(origin.x + overshoot, origin.y);

    const length = 2 * (size.width + size.height) + overshoot;
    return { path, length };
  }
}
