import type pptxgen from "pptxgenjs";

import { getEdges } from "../../../morph/contours";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { PathCurve } from "../../../utils/objects/path/getPathCurves";
import { getPptxBounds, getPptxLength } from "./getPptxBounds";

/** A shape with its own points. Missing from pptxgenjs's types, along with the constant for it. */
export const FREEFORM_SHAPE = "custGeom" as pptxgen.ShapeType;

interface Args {
  /** Where the path's coordinates start from on the slide */
  readonly origin: Position;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly pixelsPerInch: number;
}

/** Returns the place and the points of a freeform shape, which can be edited in PowerPoint. */
export function getPptxFreeform(
  curves: readonly PathCurve[],
  { origin, pixelsPerInch, scaleX, scaleY }: Args,
) {
  const bounds = getControlBounds(curves);
  // Points are measured from the shape's corner
  const x = (value: number) => getPptxLength((value - bounds.origin.x) * scaleX, pixelsPerInch);
  const y = (value: number) => getPptxLength((value - bounds.origin.y) * scaleY, pixelsPerInch);
  const points = curves.map((curve): PowerPointPoint => {
    if (curve.type === "close") {
      return { close: true };
    }
    const to = { x: x(curve.to.x), y: y(curve.to.y) };
    if (curve.type !== "cubic") {
      return curve.type === "move" ? { ...to, moveTo: true } : to;
    }
    return {
      ...to,
      curve: {
        type: "cubic",
        x1: x(curve.control1.x),
        y1: y(curve.control1.y),
        x2: x(curve.control2.x),
        y2: y(curve.control2.y),
      },
    };
  });
  const box = BoundingBox({
    origin: Position({
      x: origin.x + bounds.origin.x * scaleX,
      y: origin.y + bounds.origin.y * scaleY,
    }),
    size: Size({ width: bounds.size.width * scaleX, height: bounds.size.height * scaleY }),
  });
  return { ...getPptxBounds(box, pixelsPerInch), points };
}

type PowerPointPoint = NonNullable<pptxgen.ShapeProps["points"]>[number];

/** Returns the box around a path's points, including those that its curves bend toward. */
function getControlBounds(curves: readonly PathCurve[]): BoundingBox {
  const points = curves.flatMap((curve) =>
    curve.type === "close"
      ? []
      : curve.type === "cubic"
        ? [curve.control1, curve.control2, curve.to]
        : [curve.to],
  );
  const [left, top, right, bottom] = getEdges(points);
  return BoundingBox({
    origin: Position({ x: left, y: top }),
    size: Size({ width: right - left, height: bottom - top }),
  });
}
