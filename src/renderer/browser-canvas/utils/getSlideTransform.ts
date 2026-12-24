import { Size } from "../../../types/Size";
import { Affine, multiply } from "../../../utils/layout/affine";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { getSlidePlacement } from "./getSlidePlacement";

/** Returns how to go from what's being drawn to the slide, however many pixels it's drawn with. */
export function getSlideTransform(ctx: UnifiedCanvasContext, slideSize: Size): Affine {
  const { ctx: slideCtx, origin } = getSlidePlacement(ctx);
  const scale = slideSize.width / slideCtx.context.canvas.width;
  const { a, b, c, d, e, f } = ctx.context.getTransform();
  return multiply([scale, 0, 0, scale, origin.x * scale, origin.y * scale], [a, b, c, d, e, f]);
}
