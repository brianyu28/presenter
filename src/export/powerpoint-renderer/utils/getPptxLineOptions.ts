import type pptxgen from "pptxgenjs";

import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { getLineBoundingBox } from "../../../utils/layout/getLineBoundingBox";
import { ObjectTransform } from "../types/ObjectTransform";
import { getPptxBounds } from "./getPptxBounds";
import { DashStyle, getPptxDashType } from "./getPptxDashType";
import { getPptxStroke } from "./getPptxStroke";
import { getTransformedPosition } from "./getTransformedPosition";

interface Args {
  readonly line: DashStyle & {
    readonly color: Color;
    readonly startX: number;
    readonly startY: number;
    readonly endX: number;
    readonly endY: number;
    readonly width: number;
  };
  readonly opacity: number;
  readonly pixelsPerInch: number;
  readonly transform: ObjectTransform;
}

/** Returns the options for a PowerPoint line, which is a box with a line between two corners. */
export function getPptxLineOptions({ line, opacity, pixelsPerInch, transform }: Args) {
  const start = getTransformedPosition(Position({ x: line.startX, y: line.startY }), transform);
  const end = getTransformedPosition(Position({ x: line.endX, y: line.endY }), transform);

  return {
    ...getPptxBounds(getLineBoundingBox(start.x, start.y, end.x, end.y), pixelsPerInch),
    flipH: start.x > end.x,
    flipV: start.y > end.y,
    line: getPptxStroke(
      line.color,
      opacity,
      line.width * transform.scale,
      pixelsPerInch,
      getPptxDashType(line, line.width),
    ),
  } satisfies pptxgen.ShapeProps;
}
