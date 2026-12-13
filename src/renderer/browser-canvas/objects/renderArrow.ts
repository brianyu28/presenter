import { Arrow } from "../../../objects/Arrow";
import { getArrowPoints } from "../../../utils/objects/arrow/getArrowPoints";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawStroke } from "../utils/drawStroke";
import { drawWithOpacity } from "../utils/drawWithOpacity";
import { fillPath } from "../utils/fillPath";
import { getPathFromPositions } from "../utils/getPathFromPoints";

export const renderArrow: BrowserCanvasObjectRenderer<Arrow> = ({
  ctx,
  object: arrow,
  opacity,
  createPath2D,
}) => {
  const targetOpacity = arrow.opacity * opacity;
  if (targetOpacity === 0 || arrow.drawn === 0) {
    return;
  }

  const { arrowPoints, arrowheadPoints, doubledArrowheadPoints } = getArrowPoints(arrow);

  // The arrowhead overlaps the end of the line, so apply the color's transparency to both together
  const color = { ...arrow.color, alpha: 1 };
  drawWithOpacity(ctx, targetOpacity * arrow.color.alpha, (ctx, opacity) => {
    const { path: arrowPath } = getPathFromPositions(arrowPoints, createPath2D);
    const { path: arrowheadPath } = getPathFromPositions(arrowheadPoints, createPath2D);

    // Draw main arrow line
    drawStroke({
      color,
      ctx,
      path: arrowPath,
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
