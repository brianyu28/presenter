import { Circle } from "../../../objects/Circle";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../layout/getBoundingBox";

/** Returns where a circle's center is, given which point of it sits at `(x, y)`. */
export function getCircleCenter(circle: Circle): Position {
  const diameter = circle.radius * 2;
  const { origin } = getBoundingBox(
    Position({ x: circle.x, y: circle.y }),
    circle.anchor,
    Size({ width: diameter, height: diameter }),
  );
  return Position({ x: origin.x + circle.radius, y: origin.y + circle.radius });
}
