import { Circle } from "../../../objects/Circle";
import { getOwnDrawnBox } from "../../../utils/layout/getDrawnBox";
import { getCircleInsetFillPath } from "../../../utils/objects/circle/getCircleInsetFillPath";
import { getCirclePath } from "../../../utils/objects/circle/getCirclePath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderCircle: BrowserCanvasObjectRenderer<Circle> = (args) => {
  const { ctx, object: circle, opacity, originalObject, createPath2D } = args;
  const targetOpacity = circle.opacity * opacity;
  if (targetOpacity === 0 || (circle.drawn === 0 && circle.fillColor.alpha === 0)) {
    return;
  }

  const { path, length } = getCirclePath(circle, createPath2D);

  drawFillAndStroke({
    ctx,
    drawn: circle.drawn,
    fillColor: circle.fillColor,
    getBox: () => getOwnDrawnBox(circle, args, originalObject),
    getUncoveredPath: () => getCircleInsetFillPath(circle, createPath2D),
    opacity: targetOpacity,
    path,
    pathLength: length,
    strokeColor: circle.strokeColor,
    strokeWidth: circle.strokeWidth,
  });
};
