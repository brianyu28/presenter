import { BoundingBox } from "../../../types/BoundingBox";
import { getInchesFromPixels } from "./getUnitsFromPixels";

/** Returns the position and size of a PowerPoint object, in inches. */
export function getPptxBounds({ origin, size }: BoundingBox, pixelsPerInch: number) {
  return {
    x: getInchesFromPixels(origin.x, pixelsPerInch),
    y: getInchesFromPixels(origin.y, pixelsPerInch),
    w: getInchesFromPixels(size.width, pixelsPerInch),
    h: getInchesFromPixels(size.height, pixelsPerInch),
  };
}
