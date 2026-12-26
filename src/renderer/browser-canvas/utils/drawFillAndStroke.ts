import { BoundingBox } from "../../../types/BoundingBox";
import { Color } from "../../../types/Color";
import { Affine, IDENTITY } from "../../../utils/layout/affine";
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
  /** Returns a box that the shape is drawn inside of, if that's known, in the coordinates it's in. */
  readonly getBox: () => BoundingBox | null;
  readonly isRounded?: boolean;
  readonly isRoundedLineJoin?: boolean;
  readonly opacity: number;
  readonly path: UnifiedPath2D;
  readonly pathLength: number;
  readonly strokeColor: Color;
  readonly strokeWidth: number;
  /** What takes the path's coordinates to the ones that the shape is in. */
  readonly transform?: Affine;
}

/** Draws a shape whose stroke overlaps its fill, without the fill showing through the stroke. */
export function drawFillAndStroke({
  ctx,
  fillColor,
  getBox,
  opacity,
  path,
  strokeColor,
  strokeWidth,
  transform = IDENTITY,
  ...strokeArgs
}: Args): void {
  const hasFill = fillColor.alpha > 0;
  const hasStroke = strokeColor.alpha > 0 && strokeWidth > 0 && strokeArgs.drawn > 0;

  const draw = (ctx: UnifiedCanvasContext, opacity: number) => {
    ctx.context.save();
    ctx.context.transform(...transform);
    fillPath({ ctx, path, color: fillColor, opacity });
    drawStroke({ ...strokeArgs, ctx, path, color: strokeColor, opacity, width: strokeWidth });
    ctx.context.restore();
  };

  if (hasFill && hasStroke) {
    drawWithOpacity(ctx, opacity, getBox, draw);
  } else {
    draw(ctx, opacity);
  }
}
