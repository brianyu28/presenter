import { Polygon } from "../../../objects/Polygon";
import { getDrawnBox } from "../../../utils/layout/getDrawnBox";
import { getPolygonPath } from "../../../utils/objects/polygon/getPolygonPath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderPolygon: BrowserCanvasObjectRenderer<Polygon> = (args) => {
  const { ctx, object: polygon, opacity, originalObject, createPath2D } = args;
  const targetOpacity = polygon.opacity * opacity;
  if (targetOpacity === 0 || (polygon.drawn === 0 && polygon.fillColor.alpha === 0)) {
    return;
  }

  const { path, length } = getPolygonPath(polygon, createPath2D);

  drawFillAndStroke({
    ctx,
    drawn: polygon.drawn,
    fillColor: polygon.fillColor,
    getBox: () => getDrawnBox([originalObject], args),
    opacity: targetOpacity,
    path,
    pathLength: length,
    strokeColor: polygon.strokeColor,
    strokeWidth: polygon.strokeWidth,
  });
};
