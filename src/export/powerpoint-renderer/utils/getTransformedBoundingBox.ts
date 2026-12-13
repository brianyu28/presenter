import { Anchor } from "../../../types/Anchor";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { ObjectTransform } from "../types/ObjectTransform";
import { getTransformedPosition } from "./getTransformedPosition";

export function getTransformedBoundingBox(
  position: Position,
  anchor: Anchor,
  size: Size,
  transform: ObjectTransform,
): BoundingBox {
  return getBoundingBox(
    getTransformedPosition(position, transform),
    anchor,
    Size({ width: size.width * transform.scale, height: size.height * transform.scale }),
  );
}
