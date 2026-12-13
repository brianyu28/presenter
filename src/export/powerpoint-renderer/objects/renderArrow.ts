import { Arrow } from "../../../objects/Arrow";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxLineOptions } from "../utils/getPptxLineOptions";

export const renderArrow: PowerPointObjectRenderer<Arrow> = ({
  powerpoint,
  slide,
  object: arrow,
  originalObject,
  opacity,
  pixelsPerInch,
  renderAsImage,
  transform,
}) => {
  const targetOpacity = arrow.opacity * opacity;
  if (arrow.drawn === 0 || targetOpacity === 0) {
    return;
  }

  // PowerPoint can't draw part of an arrow
  if (arrow.drawn !== 1) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const options = getPptxLineOptions({
    line: arrow,
    opacity: targetOpacity,
    pixelsPerInch,
    transform,
  });
  const arrowType = arrow.isArrowheadFilled ? "triangle" : "arrow";

  slide.addShape(powerpoint.ShapeType.line, {
    ...options,
    line: {
      ...options.line,
      beginArrowType: arrow.isArrowheadDoubled ? arrowType : "none",
      endArrowType: arrowType,
    },
  });
};
