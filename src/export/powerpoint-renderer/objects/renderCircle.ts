import { Circle } from "../../../objects/Circle";
import { Anchor } from "../../../types/Anchor";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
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

  // PowerPoint can't draw part of an outline
  if (circle.drawn > 0 && circle.drawn < 1) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  // A circle's position is always its center
  const bounds = getTransformedBoundingBox(
    Position({ x: circle.x, y: circle.y }),
    Anchor.CENTER,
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
