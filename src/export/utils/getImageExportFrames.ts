import { Presentation } from "../../types/Presentation";
import { getSlideAnimationDuration } from "../../utils/animate/getSlideAnimationDuration";
import { getKeySlideBuildIndices } from "../../utils/slide/getKeySlideBuildIndices";
import {
  doesSlideChangeBetween,
  getPresentationTimeline,
  getSlideChanges,
  getSlideStateAtTime,
  isTimedPresentation,
  SlideChange,
} from "../../utils/timeline/slideTiming";
import { getSlideTransitionDuration } from "../../utils/transition/getSlideTransition";

export interface ImageExportFrame {
  readonly imageIndex: number;
  readonly slideIndex: number;
  readonly buildIndex: number;
  /** How far into the build it is, or for build 0, into the transition from the slide before */
  readonly buildTime: number | null;
  /**
   * An earlier image in the same export that looks exactly the same, which can be copied instead
   * of drawn again, or null if this image needs to be drawn.
   */
  readonly repeatOf: number | null;
}

/** Which part of a presentation to export. Images keep their numbers, so they can replace others. */
export interface ImageExportSelection {
  /** Slides to include, by index, or null for all of them */
  readonly slideIndices: readonly number[] | null;
  /** In milliseconds from the start of a video, or null to start at the beginning */
  readonly startTime: number | null;
  /** In milliseconds from the start of a video, or null to continue to the end */
  readonly endTime: number | null;
}

export interface GetImageExportFramesProps {
  readonly presentation: Presentation;
  readonly isAnimatedExport: boolean;
  readonly animationHoldFrames: number;
  readonly framesPerSecond: number;
  readonly selection?: ImageExportSelection | null;
}

/**
 * Returns the images to export. A presentation with a soundtrack or with slide durations is a video,
 * so each frame shows the moment at its own time, and slides change exactly when they start.
 */
export function getImageExportFrames(
  props: GetImageExportFramesProps,
): Generator<ImageExportFrame> {
  const { isAnimatedExport, presentation } = props;
  if (isAnimatedExport && isTimedPresentation(presentation)) {
    return getVideoFrames(props);
  }
  if (props.selection?.startTime != null || props.selection?.endTime != null) {
    throw new Error(
      "Only presentations with a soundtrack or slide durations can export a time range.",
    );
  }
  return getBuildFrames(props);
}

/**
 * Returns the time of a frame, in milliseconds. It's rounded to the microsecond, so that a frame at a
 * whole millisecond, like the start of a slide, isn't put just before it by rates like 24000/1001.
 */
export function getFrameTime(imageIndex: number, framesPerSecond: number): number {
  return Math.round((imageIndex * 1_000_000) / framesPerSecond) / 1000;
}

/**
 * Names an exported image by its number. Numbers are padded to the same length for every image in
 * the presentation, even when only some are exported, so that names sort in order and match those
 * of an earlier export.
 */
export function getImageFilename(
  imageIndex: number,
  imageFormat: string,
  imageCount: number,
): string {
  const digits = Math.max(4, String(imageCount - 1).length);
  return `${String(imageIndex).padStart(digits, "0")}.${imageFormat}`;
}

/** Counts the images in an export of the whole presentation, whatever part of it is selected. */
export function getImageExportCount(props: GetImageExportFramesProps): number {
  return Array.from(getImageExportFrames({ ...props, selection: null })).length;
}

function* getVideoFrames({
  presentation,
  framesPerSecond,
  selection = null,
}: GetImageExportFramesProps): Generator<ImageExportFrame> {
  const timeline = getPresentationTimeline(presentation);
  // A frame that starts before the end is included, even if the video ends partway through it
  const frameCount = Math.ceil((timeline.duration * framesPerSecond) / 1000 - 1e-9);
  const slideIndices = selection?.slideIndices == null ? null : new Set(selection.slideIndices);
  const startTime = selection?.startTime ?? -Infinity;
  const endTime = selection?.endTime ?? Infinity;

  const changesBySlide = new Map<number, SlideChange[]>();
  let previous: {
    readonly imageIndex: number;
    readonly slideIndex: number;
    readonly slideTime: number;
  } | null = null;
  let timingIndex = 0;

  for (let imageIndex = 0; imageIndex < frameCount; imageIndex++) {
    const time = getFrameTime(imageIndex, framesPerSecond);
    if (time >= endTime) {
      break;
    }

    // Slides without a length are passed over
    while (
      timingIndex < timeline.slides.length - 1 &&
      time >= (timeline.slides[timingIndex]?.end ?? Infinity)
    ) {
      timingIndex++;
    }
    const timing = timeline.slides[timingIndex];
    const slide = timing === undefined ? undefined : presentation.slides[timing.slideIndex];
    if (timing === undefined || slide === undefined) {
      break;
    }
    const { slideIndex } = timing;
    if (time < startTime || (slideIndices !== null && !slideIndices.has(slideIndex))) {
      continue;
    }

    const slideTime = time - timing.start;
    const transitionDuration = getSlideTransitionDuration(presentation, slideIndex);
    let changes = changesBySlide.get(slideIndex);
    if (changes === undefined) {
      changes = getSlideChanges(slide, transitionDuration);
      changesBySlide.set(slideIndex, changes);
    }
    const isRepeat =
      previous !== null &&
      previous.slideIndex === slideIndex &&
      !doesSlideChangeBetween(changes, previous.slideTime, slideTime);

    yield {
      imageIndex,
      slideIndex,
      ...getSlideStateAtTime(slide, slideTime, transitionDuration),
      repeatOf: isRepeat && previous !== null ? previous.imageIndex : null,
    };
    previous = { imageIndex, slideIndex, slideTime };
  }
}

function* getBuildFrames({
  presentation,
  isAnimatedExport,
  animationHoldFrames,
  framesPerSecond,
  selection = null,
}: GetImageExportFramesProps): Generator<ImageExportFrame> {
  const slideIndices = selection?.slideIndices == null ? null : new Set(selection.slideIndices);
  let imageIndex = 0;

  for (let slideIndex = 0; slideIndex < presentation.slides.length; slideIndex++) {
    const slide = presentation.slides[slideIndex];
    if (slide === undefined) {
      continue;
    }

    const isSelected = slideIndices === null || slideIndices.has(slideIndex);
    const frames: ImageExportFrame[] = [];
    // Frames held on the same build look the same, so only the first of them is drawn
    const hold = (buildIndex: number, count: number) => {
      const first = imageIndex;
      for (let i = 0; i < count; i++) {
        const index = imageIndex++;
        frames.push({
          imageIndex: index,
          slideIndex,
          buildIndex,
          buildTime: null,
          repeatOf: i === 0 ? null : first,
        });
      }
    };

    /** Adds the frames that lead to a build, or for build 0, that lead to the slide. */
    const animate = (buildIndex: number, duration: number) => {
      const frameCount = Math.ceil((duration / 1000) * framesPerSecond);
      for (let i = 0; i < frameCount; i++) {
        frames.push({
          imageIndex: imageIndex++,
          slideIndex,
          buildIndex,
          buildTime: i * (duration / frameCount),
          repeatOf: null,
        });
      }
    };

    if (isAnimatedExport) {
      animate(0, getSlideTransitionDuration(presentation, slideIndex));
      // A slide that plays its first build immediately doesn't pause on its starting state
      const isAutoPlayed =
        slideIndex > 0 && slide.autoPlayFirstBuild && slide.animations.length > 0;
      hold(0, isAutoPlayed ? 0 : animationHoldFrames);

      for (let animationIndex = 0; animationIndex < slide.animations.length; animationIndex++) {
        const animation = slide.animations[animationIndex];
        if (animation === undefined) {
          continue;
        }

        animate(animationIndex + 1, getSlideAnimationDuration(animation));
        hold(animationIndex + 1, animationHoldFrames);
      }
    } else {
      for (const buildIndex of getKeySlideBuildIndices(slide)) {
        frames.push({
          imageIndex: imageIndex++,
          slideIndex,
          buildIndex,
          buildTime: null,
          repeatOf: null,
        });
      }
    }

    if (isSelected) {
      yield* frames;
    }
  }
}
