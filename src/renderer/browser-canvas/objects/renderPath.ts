import { Path } from "../../../objects/Path";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getCurrentPathLength } from "../../../utils/objects/path/getCurrentPathLength";
import { getPathScale } from "../../../utils/objects/path/getPathScale";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderPath: BrowserCanvasObjectRenderer<Path> = (args) => {
  const { object: path, originalObject, createPath2D } = args;
  const { dashGap, dashLength, isRounded, isRoundedLineJoin } = path;
  const { origin } = getBoundingBox(
    Position({ x: path.x, y: path.y }),
    path.anchor,
    Size({ width: path.width, height: path.height }),
  );
  const { scaleX, scaleY } = getPathScale(path);
  drawFillAndStroke(args, {
    ...{ dashGap, dashLength, isRounded, isRoundedLineJoin },
    getPath: () => ({
      path: createPath2D(path.path),
      length: getCurrentPathLength(path, originalObject),
    }),
    transform: [scaleX, 0, 0, scaleY, origin.x, origin.y],
  });
};
