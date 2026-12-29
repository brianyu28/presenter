import { Arrow } from "../../../objects/Arrow";
import { getOwnDrawnBox } from "../../../utils/layout/getDrawnBox";
import { getArrowParts } from "../../../utils/objects/arrow/getArrowParts";
import { getLineCurves } from "../../../utils/objects/line/connectedLines";
import { getCurvesPath } from "../../../utils/objects/line/getCurvesPath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawStroke } from "../utils/drawStroke";
import { drawWithOpacity } from "../utils/drawWithOpacity";
import { fillPath } from "../utils/fillPath";
import { getPathFromPositions } from "../utils/getPathFromPoints";

export const renderArrow: BrowserCanvasObjectRenderer<Arrow> = (args) => {
  const { ctx, object: arrow, opacity, originalObject, createPath2D } = args;
  const targetOpacity = arrow.opacity * opacity;
  if (targetOpacity === 0 || arrow.drawn === 0) {
    return;
  }

  const curves = getLineCurves(arrow);
  const { drawnCurves, arrowheadPoints, doubledArrowheadPoints } = getArrowParts(arrow, curves);

  // The arrowhead overlaps the end of the line, so apply the color's transparency to both together
  const color = { ...arrow.color, alpha: 1 };
  const getBox = () => getOwnDrawnBox(args.object, args, originalObject);
  drawWithOpacity(ctx, targetOpacity * arrow.color.alpha, getBox, (ctx, opacity) => {
    // Dashes are placed along the whole arrow, so that they stay in place as it's drawn
    const isDashed = arrow.dashLength > 0;
    const { path: arrowPath, length: arrowLength } = getCurvesPath(
      isDashed ? curves : drawnCurves,
      createPath2D,
    );
    const { path: arrowheadPath } = getPathFromPositions(arrowheadPoints, createPath2D);

    // Draw main arrow line
    drawStroke({
      color,
      ctx,
      dashGap: arrow.dashGap,
      dashLength: arrow.dashLength,
      drawn: isDashed ? arrow.drawn : 1,
      isDrawnFromCenter: arrow.isDrawnFromCenter,
      isEndDashed: true,
      path: arrowPath,
      pathLength: arrowLength,
      opacity,
      width: arrow.width,
    });

    // Draw arrowhead
    if (arrow.isArrowheadFilled) {
      arrowheadPath.path.closePath();
      fillPath({
        ctx,
        path: arrowheadPath,
        color,
        opacity,
      });
    }
    drawStroke({
      color,
      ctx,
      path: arrowheadPath,
      opacity,
      width: arrow.width,
    });

    if (arrow.isArrowheadDoubled) {
      // Draw doubled arrowhead
      const { path: doubledArrowheadPath } = getPathFromPositions(
        doubledArrowheadPoints,
        createPath2D,
      );
      if (arrow.isArrowheadFilled) {
        doubledArrowheadPath.path.closePath();
        fillPath({
          ctx,
          path: doubledArrowheadPath,
          color,
          opacity,
        });
      }
      drawStroke({
        color,
        ctx,
        path: doubledArrowheadPath,
        opacity,
        width: arrow.width,
      });
    }
  });
};
