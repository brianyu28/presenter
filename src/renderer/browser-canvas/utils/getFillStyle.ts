import { BoundingBox } from "../../../types/BoundingBox";
import { Fill } from "../../../types/Fill";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { isGradient } from "../../../utils/gradient/fill";
import { getPaintStyle, placeGradient, transformGradient } from "../../../utils/gradient/paint";
import { Affine, IDENTITY, invert } from "../../../utils/layout/affine";

/**
 * Returns a fill as a canvas's `fillStyle`. `getBox` returns the box that a gradient goes across, and
 * `transform` takes the coordinates that the canvas is using to the ones that the box is in.
 */
export function getFillStyle(
  context: CanvasRenderingContext2D,
  fill: Fill,
  opacity: number,
  getBox: () => BoundingBox | null,
  transform: Affine = IDENTITY,
): string | CanvasGradient {
  if (!isGradient(fill)) {
    return getRgbStringForColor(fill, opacity);
  }
  const box = getBox();
  const inverse = invert(transform);
  return box === null || inverse === null
    ? "transparent"
    : getPaintStyle(context, transformGradient(inverse, placeGradient(fill, box)), opacity);
}
