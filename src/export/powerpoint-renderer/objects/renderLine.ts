import { Line } from "../../../objects/Line";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxLineOptions } from "../utils/getPptxLineOptions";

export const renderLine: PowerPointObjectRenderer<Line> = ({
  powerpoint,
  slide,
  object: line,
  originalObject,
  opacity,
  pixelsPerInch,
  renderAsImage,
  transform,
}) => {
  const targetOpacity = line.opacity * opacity;
  if (line.drawn === 0 || targetOpacity === 0) {
    return;
  }

  // PowerPoint can't draw part of a line
  if (line.drawn !== 1) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  slide.addShape(
    powerpoint.ShapeType.line,
    getPptxLineOptions({ line, opacity: targetOpacity, pixelsPerInch, transform }),
  );
};
