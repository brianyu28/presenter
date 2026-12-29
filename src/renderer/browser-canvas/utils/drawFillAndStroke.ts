import { Color } from "../../../types/Color";
import { Fill } from "../../../types/Fill";
import { PathWithLength } from "../../../types/PathWithLength";
import { SlideObject } from "../../../types/SlideObject";
import { isVisible } from "../../../utils/gradient/fill";
import { Affine, IDENTITY } from "../../../utils/layout/affine";
import { getOwnDrawnBox } from "../../../utils/layout/getDrawnBox";
import { BrowserCanvasObjectRendererArgs } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../types/UnifiedPath2D";
import { drawStroke } from "./drawStroke";
import { drawWithOpacity } from "./drawWithOpacity";
import { getFillStyle } from "./getFillStyle";

interface Shape extends SlideObject {
  readonly drawn: number;
  readonly fillColor: Fill;
  readonly strokeColor: Color;
  readonly strokeWidth: number;
}

interface Options {
  readonly dashGap?: number | null;
  readonly dashLength?: number;
  readonly getPath: () => PathWithLength;
  /**
   * Returns the part of the shape that its whole stroke doesn't cover, in the coordinates that it's
   * in, or `undefined` if it's all covered. An opaque stroke only needs that much filled, which is
   * faster than drawing both together.
   */
  readonly getUncoveredPath?: () => UnifiedPath2D | undefined;
  readonly isRounded?: boolean;
  readonly isRoundedLineJoin?: boolean;
  /** What takes the path's coordinates to the ones that the shape is in. */
  readonly transform?: Affine;
}

/** Draws a shape whose stroke overlaps its fill, without the fill showing through the stroke. */
export function drawFillAndStroke(
  args: BrowserCanvasObjectRendererArgs<Shape>,
  { getPath, getUncoveredPath, transform = IDENTITY, ...strokeOptions }: Options,
): void {
  const { ctx, object, originalObject, place } = args;
  const { drawn, fillColor, strokeColor, strokeWidth } = object;
  const opacity = object.opacity * args.opacity;
  const hasFill = isVisible(fillColor);
  const hasStroke = strokeColor.alpha > 0 && strokeWidth > 0 && drawn > 0;
  if (opacity === 0 || (!hasFill && !hasStroke)) {
    return;
  }
  const { path, length } = getPath();

  const drawFill = ({ context }: UnifiedCanvasContext, opacity: number) => {
    context.fillStyle = getFillStyle(context, fillColor, opacity, place.getBox, transform);
    context.fill(path.path);
  };
  const drawOutline = (ctx: UnifiedCanvasContext, opacity: number) =>
    drawStroke({
      ...strokeOptions,
      ...{ ctx, color: strokeColor, drawn, opacity, path, pathLength: length, width: strokeWidth },
    });
  const draw = (ctx: UnifiedCanvasContext, opacity: number) => {
    ctx.context.save();
    ctx.context.transform(...transform);
    drawFill(ctx, opacity);
    drawOutline(ctx, opacity);
    ctx.context.restore();
  };

  const isStrokeOpaque = strokeColor.alpha === 1 && drawn === 1;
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
    drawWithOpacity(ctx, opacity, () => getOwnDrawnBox(object, args, originalObject), draw);
  } else {
    draw(ctx, opacity);
  }
}
