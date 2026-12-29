import type pptxgen from "pptxgenjs";

import { isStraight } from "../../../morph/contours";
import type { Arrow } from "../../../objects/Arrow";
import type { Line } from "../../../objects/Line";
import { getLineBoundingBox } from "../../../utils/layout/getLineBoundingBox";
import { getLineCurves } from "../../../utils/objects/line/connectedLines";
import { PathCurve } from "../../../utils/objects/path/getPathCurves";
import type { PowerPointObjectRendererArgs } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "./getPptxBounds";
import { getPptxDashType } from "./getPptxDashType";
import { FREEFORM_SHAPE, getPptxFreeform } from "./getPptxFreeform";
import { getPptxStroke } from "./getPptxStroke";
import { getTransformedPosition } from "./getTransformedPosition";

/** Adds a line or arrow, whose ends can have arrowheads, to a PowerPoint slide. */
export function addPptxLine(
  {
    object: line,
    opacity,
    originalObject,
    pixelsPerInch,
    powerpoint,
    renderAsImage,
    slide,
    transform,
  }: PowerPointObjectRendererArgs<Line | Arrow>,
  arrowheads: Pick<pptxgen.ShapeLineProps, "beginArrowType" | "endArrowType"> = {},
): void {
  const targetOpacity = line.opacity * opacity;
  if (line.drawn === 0 || targetOpacity === 0) {
    return;
  }
  // PowerPoint can't draw part of a line
  if (line.drawn !== 1) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const { scale, translateX, translateY } = transform;
  const stroke = {
    ...getPptxStroke(
      line.color,
      targetOpacity,
      line.width * scale,
      pixelsPerInch,
      getPptxDashType(line, line.width),
    ),
    ...arrowheads,
  };
  const curves = getLineCurves(line);
  const [first] = curves[0]!;
  if (curves.length > 1 || !isStraight(curves[0]!)) {
    const steps = curves.map((curve): PathCurve => {
      const [, control1, control2, to] = curve;
      return isStraight(curve) ? { type: "line", to } : { type: "cubic", control1, control2, to };
    });
    slide.addShape(FREEFORM_SHAPE, {
      ...getPptxFreeform([{ type: "move", to: first }, ...steps], {
        origin: { x: translateX, y: translateY },
        scaleX: scale,
        scaleY: scale,
        pixelsPerInch,
      }),
      line: stroke,
    });
    return;
  }

  // A straight line is a box with a line between two corners
  const start = getTransformedPosition(first, transform);
  const end = getTransformedPosition(curves[0]![3], transform);
  slide.addShape(powerpoint.ShapeType.line, {
    ...getPptxBounds(getLineBoundingBox(start.x, start.y, end.x, end.y), pixelsPerInch),
    flipH: start.x > end.x,
    flipV: start.y > end.y,
    line: stroke,
  });
}
