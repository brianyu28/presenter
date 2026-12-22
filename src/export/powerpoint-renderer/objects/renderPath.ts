import type pptxgen from "pptxgenjs";

import { Path } from "../../../objects/Path";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getPathCurves, PathCurve } from "../../../utils/objects/path/getPathCurves";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getPptxDashType } from "../utils/getPptxDashType";
import { getPptxFillColor } from "../utils/getPptxFillColor";
import { getPptxStroke } from "../utils/getPptxStroke";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";
import { getInchesFromPixels } from "../utils/getUnitsFromPixels";

/** Missing from pptxgenjs's types, along with the constant for it */
const CUSTOM_SHAPE = "custGeom" as pptxgen.ShapeType;

/** Adds a path as a freeform shape, whose points can be edited in PowerPoint. */
export const renderPath: PowerPointObjectRenderer<Path> = ({
  slide,
  object: path,
  originalObject,
  opacity,
  pixelsPerInch,
  renderAsImage,
  transform,
}) => {
  const targetOpacity = path.opacity * opacity;
  const isStroked = path.strokeWidth > 0 && path.strokeColor.alpha > 0 && path.drawn > 0;
  const isFilled = path.fillColor.alpha > 0;
  if (targetOpacity === 0 || (!isStroked && !isFilled)) {
    return;
  }

  const box = getTransformedBoundingBox(
    Position({ x: path.x, y: path.y }),
    path.anchor,
    Size({ width: path.width, height: path.height }),
    transform,
  );
  const scaleX = box.size.width / path.viewboxWidth;
  const scaleY = box.size.height / path.viewboxHeight;
  const curves = getPathCurves(path.path);

  // PowerPoint can't draw part of an outline, or one that's been stretched
  const isPartial = path.drawn > 0 && path.drawn < 1;
  const isStretched = isStroked && Math.abs(scaleX - scaleY) > 1e-6;
  if (curves === null || curves[0]?.type !== "move" || isPartial || isStretched) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const bounds = getCurveBounds(curves);
  // Points are measured from the shape's corner
  const x = (value: number) =>
    getInchesFromPixels((value - bounds.origin.x) * scaleX, pixelsPerInch);
  const y = (value: number) =>
    getInchesFromPixels((value - bounds.origin.y) * scaleY, pixelsPerInch);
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

  const stroke = getPptxStroke(
    path.strokeColor,
    targetOpacity,
    isStroked ? path.strokeWidth * scaleX : 0,
    pixelsPerInch,
    getPptxDashType(path, path.strokeWidth),
  );
  slide.addShape(CUSTOM_SHAPE, {
    ...getPptxBounds(
      BoundingBox({
        origin: Position({
          x: box.origin.x + bounds.origin.x * scaleX,
          y: box.origin.y + bounds.origin.y * scaleY,
        }),
        size: Size({
          width: bounds.size.width * scaleX,
          height: bounds.size.height * scaleY,
        }),
      }),
      pixelsPerInch,
    ),
    ...(isFilled ? { fill: getPptxFillColor(path.fillColor, targetOpacity) } : {}),
    line: stroke,
    points,
  });
};

type PowerPointPoint = NonNullable<pptxgen.ShapeProps["points"]>[number];

/** Returns the box around a path's points, including those that its curves bend toward. */
function getCurveBounds(curves: readonly PathCurve[]): BoundingBox {
  const points = curves.flatMap((curve) =>
    curve.type === "close"
      ? []
      : curve.type === "cubic"
        ? [curve.control1, curve.control2, curve.to]
        : [curve.to],
  );
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return BoundingBox({
    origin: Position({ x: left, y: top }),
    size: Size({ width: right - left, height: bottom - top }),
  });
}
