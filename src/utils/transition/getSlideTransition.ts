import { Presentation } from "../../types/Presentation";
import { SlideTransition } from "../../types/SlideTransition";

type Slides = Pick<Presentation, "slides"> & Partial<Pick<Presentation, "transition">>;

/**
 * Returns the transition that plays when advancing to a slide, which is its own or the
 * presentation's, or `null` if it's shown right away.
 */
export function getSlideTransition(
  { slides, transition: defaultTransition = null }: Slides,
  slideIndex: number,
): SlideTransition | null {
  const slide = slides[slideIndex];
  if (slide === undefined || slideIndex === 0) {
    return null;
  }
  const transition = slide.transition === undefined ? defaultTransition : slide.transition;
  return transition !== null && transition.duration > 0 ? transition : null;
}

/** How long the transition to a slide takes, in milliseconds, which is 0 without one. */
export function getSlideTransitionDuration(presentation: Slides, slideIndex: number): number {
  return getSlideTransition(presentation, slideIndex)?.duration ?? 0;
}
