import {
  getPresentationTimeline,
  getSlideAnimationDuration,
  getSlideTransitionDuration,
  type Presentation,
  type Slide,
  type SlideTiming,
} from "presenter";

/** How close two times in a video have to be to count as the same, in milliseconds: about a frame */
export const FRAME_TOLERANCE = 20;

/** When a slide starts in a video, in milliseconds. */
export function getSlideStart(presentation: Presentation, slideIndex: number): number {
  return getPresentationTimeline(presentation).slides[slideIndex]?.start ?? 0;
}

/**
 * Returns the build to show for a slide. A slide in a video shows its first build rather than its
 * start, since that build plays along with the audio.
 */
export function getShownBuild(
  slide: Slide | undefined,
  buildIndex: number,
  isVideo: boolean,
): number {
  return isVideo && buildIndex === 0 && (slide?.animations.length ?? 0) > 0 ? 1 : buildIndex;
}

/** When a build starts in a video, in milliseconds since the slide's transition started. */
export function getBuildStart(
  presentation: Presentation,
  slideIndex: number,
  buildIndex: number,
): number {
  const animations = presentation.slides[slideIndex]?.animations ?? [];
  return animations
    .slice(0, Math.max(0, buildIndex - 1))
    .reduce(
      (total, build) => total + getSlideAnimationDuration(build),
      getSlideTransitionDuration(presentation, slideIndex),
    );
}

/**
 * Finds the slide that's showing at a time in a video. That's the current slide if the time is in
 * it, even if it's at the start of a slide that doesn't last any time.
 */
export function findSlideAtTime(
  spans: readonly SlideTiming[],
  time: number,
  currentIndex: number,
): number {
  const current = spans[currentIndex];
  if (
    current !== undefined &&
    time >= current.start &&
    (time < current.end || time === current.start)
  ) {
    return currentIndex;
  }
  const index = spans.findIndex(({ end }) => time < end);
  return index === -1 ? Math.max(0, spans.length - 1) : index;
}
