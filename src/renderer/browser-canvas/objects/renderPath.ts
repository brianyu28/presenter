import { Path } from "../../../objects/Path";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getOwnDrawnBox } from "../../../utils/layout/getDrawnBox";
import { getCurrentPathLength } from "../../../utils/objects/path/getCurrentPathLength";
import { getPathScale } from "../../../utils/objects/path/getPathScale";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderPath: BrowserCanvasObjectRenderer<Path> = (args) => {
  const { ctx, object: path, opacity, originalObject, createPath2D } = args;
  const targetOpacity = path.opacity * opacity;
  if (targetOpacity === 0 || (path.drawn === 0 && path.fillColor.alpha === 0)) {
    return;
  }

  const { origin } = getBoundingBox(
    Position({ x: path.x, y: path.y }),
    path.anchor,
    Size({ width: path.width, height: path.height }),
  );
  const { scaleX, scaleY } = getPathScale(path);
  drawFillAndStroke({
    ctx,
    dashGap: path.dashGap,
    dashLength: path.dashLength,
    drawn: path.drawn,
    fillColor: path.fillColor,
    getBox: () => getOwnDrawnBox(args.object, args, args.originalObject),
    isRounded: path.isRounded,
    isRoundedLineJoin: path.isRoundedLineJoin,
    opacity: targetOpacity,
    path: createPath2D(path.path),
    pathLength: getCurrentPathLength(path, originalObject),
    strokeColor: path.strokeColor,
    strokeWidth: path.strokeWidth,
    transform: [scaleX, 0, 0, scaleY, origin.x, origin.y],
  });
};
