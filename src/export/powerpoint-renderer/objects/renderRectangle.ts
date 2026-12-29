import { Rectangle } from "../../../objects/Rectangle";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { isGradient } from "../../../utils/gradient/fill";
import { clampCornerRadius } from "../../../utils/objects/rectangle/clampCornerRadius";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getPptxFillColor } from "../utils/getPptxFillColor";
import { getPptxStroke } from "../utils/getPptxStroke";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";
import { getInchesFromPixels } from "../utils/getUnitsFromPixels";

export const renderRectangle: PowerPointObjectRenderer<Rectangle> = ({
  powerpoint,
  slide,
  object: rectangle,
  originalObject,
  opacity,
  pixelsPerInch,
  renderAsImage,
  transform,
}) => {
  const targetOpacity = rectangle.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  // PowerPoint can't draw part of an outline, and `pptxgenjs` can't add gradients
  const isPartial = rectangle.drawn > 0 && rectangle.drawn < 1;
  if (isPartial || isGradient(rectangle.fillColor)) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const bounds = getTransformedBoundingBox(
    Position({ x: rectangle.x, y: rectangle.y }),
    rectangle.anchor,
    Size({ width: rectangle.width, height: rectangle.height }),
    transform,
  );
  const cornerRadius = clampCornerRadius(rectangle.cornerRadius * transform.scale, bounds.size);

  slide.addShape(cornerRadius > 0 ? powerpoint.ShapeType.roundRect : powerpoint.ShapeType.rect, {
    ...getPptxBounds(bounds, pixelsPerInch),
    fill: getPptxFillColor(rectangle.fillColor, targetOpacity),
    line: getPptxStroke(
      rectangle.strokeColor,
      targetOpacity,
      rectangle.drawn * rectangle.strokeWidth * transform.scale,
      pixelsPerInch,
    ),
    rectRadius: getInchesFromPixels(cornerRadius, pixelsPerInch),
  });
};
