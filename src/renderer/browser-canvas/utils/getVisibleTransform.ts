import { SlideObject } from "../../../types/SlideObject";
import { Affine, isFlat } from "../../../utils/layout/affine";
import { BrowserCanvasObjectRendererArgs } from "../types/BrowserCanvasObjectRenderer";
import { getSlidePlacement } from "./getSlidePlacement";
import { getSlideTransform } from "./getSlideTransform";

/**
 * Returns how to go from the coordinates that an object is being drawn with to the slide's, or
 * `null` if it can't be seen.
 */
export function getVisibleTransform({
  ctx,
  object,
  opacity,
  slideSize,
}: BrowserCanvasObjectRendererArgs<SlideObject>): Affine | null {
  const toSlide = getSlideTransform(ctx, slideSize);
  const isHidden =
    opacity * object.opacity * getSlidePlacement(ctx).opacity === 0 ||
    (object as { drawn?: number }).drawn === 0 ||
    isFlat(toSlide);
  return isHidden ? null : toSlide;
}
