import { isComputedObject } from "../../computed/defineObject";
import { expandComputedObject, ExpandOptions } from "../../computed/expandComputedObject";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import type { Group } from "../../objects/Group";
import { BoundingBox } from "../../types/BoundingBox";
import { ObjectType } from "../../types/ObjectType";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getMorphState } from "../animate/morphState";
import { getObjectKind, getObjectPlace } from "../objects/objectKinds";
import { IDENTITY, transformBox } from "./affine";
import { getUnion } from "./getUnion";
import { getOuterBox } from "./objectPlace";

/**
 * Returns a box that nothing in some objects is drawn outside of, including their strokes, or `null`
 * if that isn't known. It can be larger than what's drawn, unlike `getObjectBounds`.
 */
export function getDrawnBox(
  objects: readonly SlideObject[],
  options: ExpandOptions,
): BoundingBox | null {
  const boxes = objects.map((object) => getObjectBox(object, options));
  const nothing = BoundingBox({ size: Size({ width: 0, height: 0 }) });
  return boxes.includes(null) ? null : (getUnion(boxes) ?? nothing);
}

function getObjectBox(originalObject: SlideObject, options: ExpandOptions): BoundingBox | null {
  const object = options.getCurrentObject(originalObject) ?? resolveLiveProps(originalObject);
  // What it morphs from can be anywhere
  if (getMorphState(object) !== null) {
    return null;
  }
  const box = getOwnDrawnBox(object, options, originalObject);
  return box && getOuterBox(getObjectPlace(object, options, originalObject), box);
}

/** Returns the same for one object as it is now, in the coordinates that it's drawn with. */
export function getOwnDrawnBox(
  object: SlideObject,
  options: ExpandOptions,
  originalObject: SlideObject,
): BoundingBox | null {
  if (isComputedObject(object)) {
    return getDrawnBox(expandComputedObject(originalObject, object, options), options);
  }
  if (object.objectType === ObjectType.GROUP) {
    return getDrawnBox((object as Group).objects, options);
  }
  const overflow = getObjectKind(object)?.getOverflow?.(object, options, originalObject) ?? null;
  if (overflow === null) {
    return null;
  }
  const box = getObjectPlace(object, options, originalObject).getBox();
  return box && expandBox(box, overflow);
}

function expandBox(box: BoundingBox, distance: number): BoundingBox {
  // Something flipped can have a negative size
  const { origin, size } = transformBox(IDENTITY, box);
  return BoundingBox({
    origin: Position({ x: origin.x - distance, y: origin.y - distance }),
    size: Size({ width: size.width + 2 * distance, height: size.height + 2 * distance }),
  });
}
