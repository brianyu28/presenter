import { Rectangle } from "../../../objects/Rectangle";
import { getRectangleInsetFillPath } from "../../../utils/objects/rectangle/getRectangleInsetFillPath";
import { getRectanglePath } from "../../../utils/objects/rectangle/getRectanglePath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderRectangle: BrowserCanvasObjectRenderer<Rectangle> = (args) => {
  const { object: rectangle, createPath2D } = args;
  drawFillAndStroke(args, {
    getPath: () => getRectanglePath(rectangle, createPath2D),
    getUncoveredPath: () => getRectangleInsetFillPath(rectangle, createPath2D),
  });
};
