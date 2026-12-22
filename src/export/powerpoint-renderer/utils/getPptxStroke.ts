import type pptxgen from "pptxgenjs";

import { Color } from "../../../types/Color";
import { getPptxFillColor } from "./getPptxFillColor";
import { getPointsFromPixels } from "./getUnitsFromPixels";

/** Returns the outline of a PowerPoint shape. */
export function getPptxStroke(
  color: Color,
  opacity: number,
  width: number,
  pixelsPerInch: number,
  dashType: pptxgen.ShapeLineProps["dashType"] | null = null,
): pptxgen.ShapeLineProps {
  if (width === 0) {
    return { type: "none" };
  }
  return {
    ...getPptxFillColor(color, opacity),
    width: getPointsFromPixels(width, pixelsPerInch),
    ...(dashType === null ? {} : { dashType }),
  };
}
