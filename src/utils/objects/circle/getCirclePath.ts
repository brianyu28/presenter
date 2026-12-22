import { Circle } from "../../../objects/Circle";
import { UnifiedPath2D } from "../../../renderer/browser-canvas/types/UnifiedPath2D";
import { PathWithLength } from "../../../types/PathWithLength";
import { getCircleCenter } from "./getCircleCenter";

export function getCirclePath(circle: Circle, createPath: () => UnifiedPath2D): PathWithLength {
  const path = createPath();
  const startAngle = -Math.PI / 2;

  const { x, y } = getCircleCenter(circle);
  // Safari ignores line dashes on a path that is only a full arc, so `drawn` needs this moveTo
  path.path.moveTo(x, y - circle.radius);
  path.path.arc(x, y, circle.radius, startAngle, startAngle + 2 * Math.PI);
  const length = 2 * Math.PI * circle.radius;
  return { path, length };
}
