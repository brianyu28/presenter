import { Polygon } from "../../../objects/Polygon";
import { getPolygonPath } from "../../../utils/objects/polygon/getPolygonPath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawFillAndStroke } from "../utils/drawFillAndStroke";

export const renderPolygon: BrowserCanvasObjectRenderer<Polygon> = (args) => {
  drawFillAndStroke(args, { getPath: () => getPolygonPath(args.object, args.createPath2D) });
};
