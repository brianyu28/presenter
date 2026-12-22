import { Path } from "../../../objects/Path";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getCurrentPathLength } from "../../../utils/objects/path/getCurrentPathLength";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderPath: BrowserCanvasObjectRenderer<Path> = ({
  ctx,
  object: path,
  originalObject,
  opacity,
  createPath2D,
}) => {
  const targetOpacity = path.opacity * opacity;
  if (targetOpacity === 0 || (path.drawn === 0 && path.fillColor.alpha === 0)) {
    return;
  }

  const { origin } = getBoundingBox(
    Position({ x: path.x, y: path.y }),
    path.anchor,
    Size({ width: path.width, height: path.height }),
  );
  const path2D = createPath2D(path.path);

  ctx.context.save();
  ctx.context.translate(origin.x, origin.y);
  ctx.context.scale(path.width / path.viewboxWidth, path.height / path.viewboxHeight);

  drawFillAndStroke({
    ctx,
    dashGap: path.dashGap,
    dashLength: path.dashLength,
    drawn: path.drawn,
    fillColor: path.fillColor,
    isRounded: path.isRounded,
    isRoundedLineJoin: path.isRoundedLineJoin,
    opacity: targetOpacity,
    path: path2D,
    pathLength: getCurrentPathLength(path, originalObject),
    strokeColor: path.strokeColor,
    strokeWidth: path.strokeWidth,
  });

  // Undo transformations
  ctx.context.restore();
};
