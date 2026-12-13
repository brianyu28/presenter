import { Path } from "../../../objects/Path";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getCurrentPathLength } from "../../../utils/objects/path/getCurrentPathLength";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawStroke } from "../utils/drawStroke";
import { fillPath } from "../utils/fillPath";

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

  fillPath({
    ctx,
    path: path2D,
    color: path.fillColor,
    opacity: targetOpacity,
  });

  drawStroke({
    color: path.strokeColor,
    ctx,
    drawn: path.drawn,
    isRounded: path.isRounded,
    isRoundedLineJoin: path.isRoundedLineJoin,
    path: path2D,
    pathLength: getCurrentPathLength(path, originalObject),
    opacity: targetOpacity,
    width: path.strokeWidth,
  });

  // Undo transformations
  ctx.context.restore();
};
