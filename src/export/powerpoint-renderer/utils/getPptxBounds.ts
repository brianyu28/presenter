import { BoundingBox } from "../../../types/BoundingBox";
import { getInchesFromPixels } from "./getUnitsFromPixels";

const UNITS_PER_INCH = 914400;

/** Returns the position and size of a PowerPoint object, in the way that `pptxgenjs` reads them. */
export function getPptxBounds({ origin, size }: BoundingBox, pixelsPerInch: number) {
  return {
    x: getPptxLength(origin.x, pixelsPerInch),
    y: getPptxLength(origin.y, pixelsPerInch),
    w: getPptxLength(size.width, pixelsPerInch),
    h: getPptxLength(size.height, pixelsPerInch),
  };
}

/** Returns a length in inches, unless it's 100 or more, which `pptxgenjs` reads in PowerPoint's units. */
export function getPptxLength(pixels: number, pixelsPerInch: number): number {
  const inches = getInchesFromPixels(pixels, pixelsPerInch);
  return inches < 100 ? inches : Math.round(inches * UNITS_PER_INCH);
}
