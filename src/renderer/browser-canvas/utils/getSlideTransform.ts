import { Size } from "../../../types/Size";
import { Affine, multiply } from "../../../utils/layout/affine";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";

/** Returns how to go from what's being drawn to the slide, however many pixels it's drawn with. */
export function getSlideTransform({ context }: UnifiedCanvasContext, slideSize: Size): Affine {
  const scale = slideSize.width / context.canvas.width;
  const { a, b, c, d, e, f } = context.getTransform();
  return multiply([scale, 0, 0, scale, 0, 0], [a, b, c, d, e, f]);
}
