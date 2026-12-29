import { Circle } from "../../../objects/Circle";
import { getCircleInsetFillPath } from "../../../utils/objects/circle/getCircleInsetFillPath";
import { getCirclePath } from "../../../utils/objects/circle/getCirclePath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderCircle: BrowserCanvasObjectRenderer<Circle> = (args) => {
  const { object: circle, createPath2D } = args;
  drawFillAndStroke(args, {
    getPath: () => getCirclePath(circle, createPath2D),
    getUncoveredPath: () => getCircleInsetFillPath(circle, createPath2D),
  });
};
