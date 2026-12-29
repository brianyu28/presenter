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
  /**
   * Returns the part of the shape that its whole stroke doesn't cover, in the coordinates that it's
   * in, or `undefined` if it's all covered. An opaque stroke only needs that much filled, which is
   * faster than drawing both together.
   */
  readonly getUncoveredPath?: () => UnifiedPath2D | undefined;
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
  getUncoveredPath,
  opacity,
  path,
  strokeColor,
  strokeWidth,
  transform = IDENTITY,
  ...strokeArgs
}: Args): void {
  const hasFill = fillColor.alpha > 0;
  const hasStroke = strokeColor.alpha > 0 && strokeWidth > 0 && strokeArgs.drawn > 0;

  const drawFill = (ctx: UnifiedCanvasContext, opacity: number) =>
    fillPath({ ctx, path, color: fillColor, opacity });
  const drawOutline = (ctx: UnifiedCanvasContext, opacity: number) =>
    drawStroke({ ...strokeArgs, ctx, path, color: strokeColor, opacity, width: strokeWidth });
  const draw = (ctx: UnifiedCanvasContext, opacity: number) => {
    ctx.context.save();
    ctx.context.transform(...transform);
    drawFill(ctx, opacity);
    drawOutline(ctx, opacity);
    ctx.context.restore();
  };

  const isStrokeOpaque = strokeColor.alpha === 1 && strokeArgs.drawn === 1;
  if (hasFill && hasStroke && opacity < 1 && isStrokeOpaque && getUncoveredPath) {
    const uncoveredPath = getUncoveredPath();
    if (uncoveredPath !== undefined) {
      ctx.context.save();
      ctx.context.clip(uncoveredPath.path);
      drawFill(ctx, opacity);
      ctx.context.restore();
    }
    drawOutline(ctx, opacity);
  } else if (hasFill && hasStroke) {
    drawWithOpacity(ctx, opacity, getBox, draw);
  } else {
    draw(ctx, opacity);
  }
}
