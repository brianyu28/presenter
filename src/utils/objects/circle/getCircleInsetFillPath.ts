import { Circle } from "../../../objects/Circle";
import { UnifiedPath2D } from "../../../renderer/browser-canvas/types/UnifiedPath2D";
import { getCircleCenter } from "./getCircleCenter";

/**
 * Returns a circle path that is smaller than the original by half the stroke width.
 * This is used as a clip region when drawing semi-transparent shapes.
 * The inset grows as the stroke is drawn, so that the fill doesn't abruptly change size.
 */
export function getCircleInsetFillPath(
  circle: Circle,
  createPath: () => UnifiedPath2D,
): UnifiedPath2D | undefined {
  const insetRadius = circle.radius - (circle.strokeWidth * circle.drawn) / 2;
  if (insetRadius <= 0) {
    return undefined;
  }

  const path = createPath();
  const startAngle = -Math.PI / 2;
  const { x, y } = getCircleCenter(circle);
  path.path.arc(x, y, insetRadius, startAngle, startAngle + 2 * Math.PI);
  return path;
}
