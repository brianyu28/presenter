import { Fill } from "../../types/Fill";
import { Presentation } from "../../types/Presentation";
import { interpolateFill } from "../interpolate/interpolateFill";
import { getSlideTransition } from "../transition/getSlideTransition";

/**
 * Returns what's behind a slide, which is its own or the presentation's. During the slide's
 * transition, `transitionTime` milliseconds in, it's between the last slide's color and its own.
 */
export function getBackgroundColor(
  presentation: Presentation,
  slideIndex: number,
  transitionTime: number | null = null,
): Fill {
  const getOwnColor = (index: number) =>
    presentation.slides[index]?.backgroundColor ?? presentation.backgroundColor;
  const color = getOwnColor(slideIndex);
  const transition = transitionTime === null ? null : getSlideTransition(presentation, slideIndex);
  if (transitionTime === null || transition === null) {
    return color;
  }
  const { duration, easing } = transition;
  const progress = easing(Math.min(transitionTime / duration, 1));
  return interpolateFill.interpolate(getOwnColor(slideIndex - 1), color, progress);
}
