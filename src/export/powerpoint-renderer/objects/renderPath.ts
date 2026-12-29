import { Path } from "../../../objects/Path";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { isGradient, isVisible } from "../../../utils/gradient/fill";
import { getPathCurves } from "../../../utils/objects/path/getPathCurves";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxDashType } from "../utils/getPptxDashType";
import { getPptxFillColor } from "../utils/getPptxFillColor";
import { FREEFORM_SHAPE, getPptxFreeform } from "../utils/getPptxFreeform";
import { getPptxStroke } from "../utils/getPptxStroke";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";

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
  const isFilled = isVisible(path.fillColor);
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

  // PowerPoint can't draw part of an outline, or one that's been stretched, and `pptxgenjs` can't add
  // gradients
  const isPartial = path.drawn > 0 && path.drawn < 1;
  const isStretched = isStroked && Math.abs(scaleX - scaleY) > 1e-6;
  if (
    curves === null ||
    curves[0]?.type !== "move" ||
    isPartial ||
    isStretched ||
    isGradient(path.fillColor)
  ) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const stroke = getPptxStroke(
    path.strokeColor,
    targetOpacity,
    isStroked ? path.strokeWidth * scaleX : 0,
    pixelsPerInch,
    getPptxDashType(path, path.strokeWidth),
  );
  slide.addShape(FREEFORM_SHAPE, {
    ...getPptxFreeform(curves, { origin: box.origin, scaleX, scaleY, pixelsPerInch }),
    ...(isFilled ? { fill: getPptxFillColor(path.fillColor, targetOpacity) } : {}),
    line: stroke,
  });
};
