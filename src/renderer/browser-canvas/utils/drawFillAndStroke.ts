import { Color } from "../../../types/Color";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../types/UnifiedPath2D";
import { drawStroke } from "./drawStroke";
import { drawWithOpacity } from "./drawWithOpacity";
import { fillPath } from "./fillPath";

interface Args {
  readonly ctx: UnifiedCanvasContext;
  readonly dashGap?: number | null;
  readonly dashLength?: number;
  readonly drawn: number;
  readonly fillColor: Color;
  readonly isRounded?: boolean;
  readonly isRoundedLineJoin?: boolean;
  readonly opacity: number;
  readonly path: UnifiedPath2D;
  readonly pathLength: number;
  readonly strokeColor: Color;
  readonly strokeWidth: number;
}

/** Draws a shape whose stroke overlaps its fill, without the fill showing through the stroke. */
export function drawFillAndStroke({
  ctx,
  fillColor,
  opacity,
  path,
  strokeColor,
  strokeWidth,
  ...strokeArgs
}: Args): void {
  const hasFill = fillColor.alpha > 0;
  const hasStroke = strokeColor.alpha > 0 && strokeWidth > 0 && strokeArgs.drawn > 0;

  const draw = (ctx: UnifiedCanvasContext, opacity: number) => {
    fillPath({ ctx, path, color: fillColor, opacity });
    drawStroke({ ...strokeArgs, ctx, path, color: strokeColor, opacity, width: strokeWidth });
  };

  if (hasFill && hasStroke) {
    drawWithOpacity(ctx, opacity, null, draw);
  } else {
    draw(ctx, opacity);
  }
}
