import { Position } from "../../../types/Position";
import { ObjectTransform } from "../types/ObjectTransform";

export function getTransformedPosition({ x, y }: Position, transform: ObjectTransform): Position {
  return Position({
    x: x * transform.scale + transform.translateX,
    y: y * transform.scale + transform.translateY,
  });
}
