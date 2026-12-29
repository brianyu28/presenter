import { isMark } from "../../computed/markedArea";
import { Anchor } from "../../types/Anchor";
import { BoundingBox } from "../../types/BoundingBox";
import { Position } from "../../types/Position";
import { SlideObject } from "../../types/SlideObject";
import { Affine, aroundPoint, IDENTITY, multiply, rotateAround, transformBox } from "./affine";
import { getAnchorPoint } from "./getBoundingBox";

/** Where an object is drawn, and how it's turned and scaled there. */
export interface ObjectPlace {
  /** Goes from the coordinates that the object is drawn with to those of whatever it's in. */
  readonly transform: Affine;
  /**
   * Returns the box that it's drawn in before the transform, without counting stroke widths, or
   * `null` if its size isn't known.
   */
  readonly getBox: () => BoundingBox | null;
}

/** Returns the place of an object that turns around its center, and is scaled from its anchor, if it has one. */
export function getPlaceFromBox(
  object: SlideObject & Partial<Position>,
  { rotation, scale }: Pick<SlideObject, "rotation" | "scale">,
  getBox: () => BoundingBox | null,
): ObjectPlace {
  const box = rotation === 0 && scale === 1 ? null : getBox();
  if (box === null) {
    return { transform: IDENTITY, getBox };
  }
  const center = getAnchorPoint(box, Anchor.CENTER);
  // Marks can move between objects and a position of their own, without a jump. Another object's own
  // `x` and `y` could be something else, like a chart's data.
  const isAnchored =
    typeof object.x === "number" && typeof object.y === "number" && !isMark(object);
  const anchor = isAnchored ? (object as Position) : center;
  return {
    transform: multiply(
      aroundPoint(anchor, [scale, 0, 0, scale, 0, 0]),
      rotateAround(center, rotation),
    ),
    getBox: () => box,
  };
}

/** Returns the box around something drawn with an object's coordinates, in those of what it's in. */
export function getOuterBox(
  { transform }: ObjectPlace,
  box: BoundingBox | null,
): BoundingBox | null {
  return box === null || transform === IDENTITY ? box : transformBox(transform, box);
}
