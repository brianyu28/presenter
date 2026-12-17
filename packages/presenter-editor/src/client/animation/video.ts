import type { Presentation, Slide } from "presenter";

import { getDuration } from "./animations";

/** How close two times in a video have to be to count as the same, in milliseconds: about a frame */
export const FRAME_TOLERANCE = 20;

/** A presentation's audio, for presentations that are videos. */
export interface SoundtrackInfo {
  readonly src: string;
  /** Where in the audio the first slide starts, in milliseconds */
  readonly start: number;
}

/** Where a slide is in a video, in milliseconds from the start of the first slide. */
export interface SlideSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Returns a presentation's soundtrack, which makes it a video, or null if it doesn't have one. This
 * works the same way as Presenter.js, which the editor can't call directly since the presentation
 * has its own copy.
 */
export function getSoundtrack(presentation: Presentation): SoundtrackInfo | null {
  const soundtrack = (presentation as { soundtrack?: SoundtrackInfo | null }).soundtrack;
  return soundtrack == null ? null : soundtrack;
}

/** The slide's duration in a video, if it has one. */
export function getOwnDuration(slide: Slide): number | null {
  return (slide as { duration?: number | null }).duration ?? null;
}

/** How long it takes to play all of a slide's builds, one after another. */
export function getBuildsDuration(slide: Slide): number {
  return slide.animations.reduce((total, build) => total + getDuration(build), 0);
}

/** How long a slide lasts in a video. */
export function getSlideDuration(slide: Slide): number {
  return Math.max(0, getOwnDuration(slide) ?? getBuildsDuration(slide));
}

/** When each slide starts and ends in a video. */
export function getSlideSpans(presentation: Presentation): SlideSpan[] {
  let start = 0;
  return presentation.slides.map((slide) => {
    const end = start + getSlideDuration(slide);
    const span = { start, end };
    start = end;
    return span;
  });
}

/** When a slide starts in a video, in milliseconds. */
export function getSlideStart(presentation: Presentation, slideIndex: number): number {
  return getSlideSpans(presentation)[slideIndex]?.start ?? 0;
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

/** When a build starts, in milliseconds since the slide's first build started. */
export function getBuildStart(slide: Slide, buildIndex: number): number {
  return slide.animations
    .slice(0, Math.max(0, buildIndex - 1))
    .reduce((total, build) => total + getDuration(build), 0);
}

/** What a slide shows at a time since its first build started, as its builds play in turn. */
export function getStateAtTime(
  slide: Slide,
  time: number,
): { readonly buildIndex: number; readonly buildTime: number | null } {
  let buildStart = 0;
  for (let buildIndex = 1; buildIndex <= slide.animations.length; buildIndex++) {
    const duration = getDuration(slide.animations[buildIndex - 1]);
    if (time < buildStart + duration) {
      return { buildIndex, buildTime: Math.max(0, time - buildStart) };
    }
    buildStart += duration;
  }
  return { buildIndex: slide.animations.length, buildTime: null };
}

/**
 * Finds the slide that's showing at a time in a video. That's the current slide if the time is in
 * it, even if it's at the start of a slide that doesn't last any time.
 */
export function findSlideAtTime(
  spans: readonly SlideSpan[],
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
