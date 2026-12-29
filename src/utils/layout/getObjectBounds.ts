import type { ExpandOptions } from "../../computed/expandComputedObject";
import { BoundingBox } from "../../types/BoundingBox";
import { SlideObject } from "../../types/SlideObject";
import { getObjectPlace } from "../objects/objectKinds";
import { getOuterBox } from "./objectPlace";

/**
 * Returns the box that an object is drawn in, in the coordinates of whatever it's in, without
 * counting stroke widths. Returns `null` for objects whose size isn't known.
 */
export function getObjectBounds(
  object: SlideObject,
  options: ExpandOptions,
  originalObject: SlideObject = object,
): BoundingBox | null {
  const place = getObjectPlace(object, options, originalObject);
  return getOuterBox(place, place.getBox());
}
