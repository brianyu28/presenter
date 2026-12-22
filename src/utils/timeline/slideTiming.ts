import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { getAnimationSchedule } from "../animate/getAnimationSchedule";
import { getSlideAnimationDuration } from "../animate/getSlideAnimationDuration";
import { getSlideTransitionDuration } from "../transition/getSlideTransition";

/** Where a slide is in a video, in milliseconds from the start of the first slide. */
export interface SlideTiming {
  readonly slideIndex: number;
  readonly start: number;
  readonly end: number;
}

export interface PresentationTimeline {
  readonly slides: SlideTiming[];
  /** In milliseconds */
  readonly duration: number;
}

/**
 * A build of a slide, and how far into it, which is null once the build has finished. Partway into
 * build 0 is partway through the transition from the slide before.
 */
export interface SlideBuildState {
  readonly buildIndex: number;
  readonly buildTime: number | null;
}

/** A span of time during which a slide changes, in milliseconds since the slide started. */
export interface SlideChange {
  readonly start: number;
  readonly end: number;
}

/** Whether a presentation is meant to play as a video, with a length for each slide. */
export function isTimedPresentation({ slides, soundtrack }: Presentation): boolean {
  return soundtrack !== null || slides.some(({ duration }) => duration !== null);
}

/** How long it takes to play all of a slide's builds, one after another, in milliseconds. */
export function getSlideBuildsDuration(slide: Slide): number {
  return slide.animations.reduce(
    (total, animation) => total + getSlideAnimationDuration(animation),
    0,
  );
}

/** How long a slide lasts in a video, in milliseconds, starting with its transition. */
function getSlideDuration(slide: Slide, transitionDuration: number): number {
  return Math.max(0, slide.duration ?? transitionDuration + getSlideBuildsDuration(slide));
}

/** Returns when each slide starts and ends in a video. */
export function getPresentationTimeline(
  presentation: Pick<Presentation, "slides" | "transition">,
): PresentationTimeline {
  let start = 0;
  const timings = presentation.slides.map((slide, slideIndex) => {
    const transitionDuration = getSlideTransitionDuration(presentation, slideIndex);
    const end = start + getSlideDuration(slide, transitionDuration);
    const timing = { slideIndex, start, end };
    start = end;
    return timing;
  });
  return { slides: timings, duration: start };
}

/**
 * Returns what a slide shows at a time since it started, as its transition and then its builds play
 * in turn.
 */
export function getSlideStateAtTime(
  slide: Slide,
  time: number,
  transitionDuration: number,
): SlideBuildState {
  if (time < transitionDuration) {
    return { buildIndex: 0, buildTime: Math.max(0, time) };
  }
  let buildStart = transitionDuration;
  for (let buildIndex = 1; buildIndex <= slide.animations.length; buildIndex++) {
    const animation = slide.animations[buildIndex - 1];
    const duration = animation === undefined ? 0 : getSlideAnimationDuration(animation);
    if (time < buildStart + duration) {
      return { buildIndex, buildTime: Math.max(0, time - buildStart) };
    }
    buildStart += duration;
  }
  return { buildIndex: slide.animations.length, buildTime: null };
}

/**
 * Returns each span of time during which a slide's objects change, as its transition and then its
 * builds play in turn.
 */
export function getSlideChanges(slide: Slide, transitionDuration: number): SlideChange[] {
  const changes: SlideChange[] =
    transitionDuration > 0 ? [{ start: 0, end: transitionDuration }] : [];
  let buildStart = transitionDuration;
  for (const animation of slide.animations) {
    for (const { changeTime, endTime } of getAnimationSchedule(animation)) {
      changes.push({ start: buildStart + changeTime, end: buildStart + endTime });
    }
    buildStart += getSlideAnimationDuration(animation);
  }
  return changes;
}

/** Whether a slide can look different at time `to` than at time `from`, which is earlier. */
export function doesSlideChangeBetween(
  changes: readonly SlideChange[],
  from: number,
  to: number,
): boolean {
  return changes.some(({ start, end }) =>
    end <= start ? from < start && start <= to : start < to && end > from,
  );
}
