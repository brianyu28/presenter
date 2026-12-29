import { Rectangle } from "../../../objects/Rectangle";
import { getOwnDrawnBox } from "../../../utils/layout/getDrawnBox";
import { getRectangleInsetFillPath } from "../../../utils/objects/rectangle/getRectangleInsetFillPath";
import { getRectanglePath } from "../../../utils/objects/rectangle/getRectanglePath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderRectangle: BrowserCanvasObjectRenderer<Rectangle> = (args) => {
  const { ctx, object: rectangle, opacity, originalObject, createPath2D } = args;
  const targetOpacity = rectangle.opacity * opacity;
  if (targetOpacity === 0 || (rectangle.drawn === 0 && rectangle.fillColor.alpha === 0)) {
    return;
  }

  const { path, length } = getRectanglePath(rectangle, createPath2D);

  drawFillAndStroke({
    ctx,
    drawn: rectangle.drawn,
    fillColor: rectangle.fillColor,
    getBox: () => getOwnDrawnBox(rectangle, args, originalObject),
    getUncoveredPath: () => getRectangleInsetFillPath(rectangle, createPath2D),
    opacity: targetOpacity,
    path,
    pathLength: length,
    strokeColor: rectangle.strokeColor,
    strokeWidth: rectangle.strokeWidth,
  });
};
