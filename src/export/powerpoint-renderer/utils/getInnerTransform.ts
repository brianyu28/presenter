import { Position } from "../../../types/Position";
import { Affine } from "../../../utils/layout/affine";
import { ObjectTransform } from "../types/ObjectTransform";
import { getTransformedPosition } from "./getTransformedPosition";

/**
 * Returns how to go from an object's own coordinates to the slide's, given how to go from the ones
 * that it's in. Returns `null` if it's turned, skewed, flipped or stretched, since objects in
 * PowerPoint can only be moved and resized.
 */
export function getInnerTransform(
  [a, b, c, d, e, f]: Affine,
  outer: ObjectTransform,
): ObjectTransform | null {
  if (b !== 0 || c !== 0 || a !== d || a < 0) {
    return null;
  }
  const { x, y } = getTransformedPosition(Position({ x: e, y: f }), outer);
  return { translateX: x, translateY: y, scale: a * outer.scale };
}
