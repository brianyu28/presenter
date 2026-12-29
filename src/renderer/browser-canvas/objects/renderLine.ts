import { Line } from "../../../objects/Line";
import { getLineCurves } from "../../../utils/objects/line/connectedLines";
import { getCurvesPath } from "../../../utils/objects/line/getCurvesPath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawStroke } from "../utils/drawStroke";

export const renderLine: BrowserCanvasObjectRenderer<Line> = ({
  ctx,
  object: line,
  opacity,
  createPath2D,
}) => {
  const targetOpacity = line.opacity * opacity;
  if (targetOpacity === 0 || line.drawn === 0) {
    return;
  }

  const { path, length } = getCurvesPath(getLineCurves(line), createPath2D);

  drawStroke({
    color: line.color,
    ctx,
    dashGap: line.dashGap,
    dashLength: line.dashLength,
    drawn: line.drawn,
    isDrawnFromCenter: line.isDrawnFromCenter,
    isRounded: line.isRounded,
    isRoundedLineJoin: line.isRounded,
    path,
    pathLength: length,
    opacity: targetOpacity,
    width: line.width,
  });
};
