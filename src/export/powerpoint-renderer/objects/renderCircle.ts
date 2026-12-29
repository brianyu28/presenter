import { Circle } from "../../../objects/Circle";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { isGradient } from "../../../utils/gradient/fill";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getPptxFillColor } from "../utils/getPptxFillColor";
import { getPptxStroke } from "../utils/getPptxStroke";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";

export const renderCircle: PowerPointObjectRenderer<Circle> = ({
  powerpoint,
  slide,
  object: circle,
  originalObject,
  opacity,
  pixelsPerInch,
  renderAsImage,
  transform,
}) => {
  const targetOpacity = circle.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  // PowerPoint can't draw part of an outline, and `pptxgenjs` can't add gradients
  const isPartial = circle.drawn > 0 && circle.drawn < 1;
  if (isPartial || isGradient(circle.fillColor)) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const bounds = getTransformedBoundingBox(
    Position({ x: circle.x, y: circle.y }),
    circle.anchor,
    Size({ width: circle.radius * 2, height: circle.radius * 2 }),
    transform,
  );

  slide.addShape(powerpoint.ShapeType.ellipse, {
    ...getPptxBounds(bounds, pixelsPerInch),
    fill: getPptxFillColor(circle.fillColor, targetOpacity),
    line: getPptxStroke(
      circle.strokeColor,
      targetOpacity,
      circle.drawn * circle.strokeWidth * transform.scale,
      pixelsPerInch,
    ),
  });
};
