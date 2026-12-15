import type { Presentation, Slide } from "presenter";

/** Enough about a slide to tell what's changed later on. */
export interface SlideSummary {
  readonly title: string;
  readonly builds: string[];
}

export function getSlideSummary({ animations, title }: Slide): SlideSummary {
  return {
    title,
    // Changes to an object aren't changes to the builds that animate it
    builds: animations.map((build) =>
      JSON.stringify(build, (key, value) => (key === "object" ? undefined : value)),
    ),
  };
}

/** Returns everything about each slide, to find ones that are different later on. */
export function getSlideStates({ slides }: Presentation): string[] {
  return slides.map((slide) => {
    try {
      return JSON.stringify(slide);
    } catch {
      // Slides could have anything in them, even something that refers to itself
      return "";
    }
  });
}

/**
 * Finds the slide that's different from before, or null if it's the current one or there isn't one.
 * When slides have been added or removed, it's the first one that's in a different place.
 */
export function findChangedSlide(
  before: string[],
  presentation: Presentation,
  currentIndex: number,
): number | null {
  const after = getSlideStates(presentation);
  const isChanged = (index: number) => before[index] !== after[index];
  if (before.length === after.length && isChanged(currentIndex)) {
    return null;
  }
  const index = after.findIndex((_, slideIndex) => isChanged(slideIndex));
  return index === -1 || index === currentIndex ? null : index;
}
