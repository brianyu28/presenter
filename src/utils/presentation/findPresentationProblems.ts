import { isAroundObjects } from "../../computed/markedArea";
import { isLiveValue } from "../../live/values/LiveValue";
import type { Image } from "../../objects/Image";
import type { Rectangle } from "../../objects/Rectangle";
import type { Text } from "../../objects/Text";
import { getPlainText } from "../../text/getPlainText";
import { getTextContent } from "../../text/getTextContent";
import { getLinkedUnits } from "../../text/getTextLinks";
import { AnimationType } from "../../types/AnimationType";
import { ObjectType } from "../../types/ObjectType";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { isVariable } from "../../variables/Variable";
import { getAnimationParts } from "../animate/getAnimationParts";
import { findSlideIndex } from "../link/findSlideIndex";
import { getProtocol, getUsableLink } from "../link/webAddress";
import { getSlideBuildsDuration } from "../timeline/slideTiming";
import { getSlideTransitionDuration } from "../transition/getSlideTransition";
import { getContentLists } from "../transition/matchObjects";
import { getImageUrlById } from "./getImageUrlById";
import { getReferencedObjects } from "./getObjectChildren";
import { getInitialObjectState } from "./getObjectState";
import { getObjectsBySlide, getPresentationObjects } from "./getPresentationObjects";
import { getShownSlides } from "./getShownSlides";

/** Something that's likely a mistake, which would otherwise have no visible explanation. */
export interface PresentationProblem {
  /** The slide that it's on, or `null` if it's about the whole presentation */
  readonly slideIndex: number | null;
  /** The build that it's in, if it's in one */
  readonly buildIndex?: number;
  readonly message: string;
}

/** Yields likely mistakes that can be found without drawing the presentation. */
export function* findPresentationProblems(
  presentation: Presentation,
): Generator<PresentationProblem> {
  yield* findMissingImages(presentation);
  yield* findMissingObjects(presentation);
  yield* findDuplicateKeys(presentation);
  yield* findBrokenLinks(presentation);
  yield* findDuplicateShortcuts(presentation);
  yield* findLongBuilds(presentation);
  yield* findSoundtrackProblems(presentation);
}

/**
 * Returns what to call an object in a message, like `The text “Hello”` or `The Circle at 40, 90`.
 */
export function describeObject(object: SlideObject): string {
  if (object.objectType === ObjectType.TEXT) {
    const [line = ""] = getPlainText(getTextContent(object as Text))
      .trim()
      .split("\n");
    return `The text “${line.length > 40 ? `${line.slice(0, 40).trimEnd()}…` : line}”`;
  }
  const { x, y } = object as Partial<Rectangle>;
  const position =
    typeof x === "number" && typeof y === "number" && !isAroundObjects(object)
      ? ` at ${Math.round(x)}, ${Math.round(y)}`
      : "";
  return `The ${object.objectType}${position}`;
}

function* findMissingImages(presentation: Presentation): Generator<PresentationProblem> {
  const urlById = getImageUrlById(presentation);
  for (const object of getPresentationObjects(presentation)) {
    if (object.objectType === ObjectType.IMAGE) {
      const { imageId } = object as Image;
      if (imageId && urlById[imageId] === undefined) {
        const message = `Image ID "${imageId}" isn't in the presentation's image resources.`;
        yield { slideIndex: null, message };
      }
    }
  }
}

function* findMissingObjects(presentation: Presentation): Generator<PresentationProblem> {
  for (const [slideIndex, slide] of getShownSlides(presentation).entries()) {
    const objectState = getInitialObjectState(slide);
    const findMissingReferences = function* (object: SlideObject, buildIndex: number) {
      for (const other of getReferencedObjects(object)) {
        if (!objectState.has(other)) {
          const name = describeObject(other).replace(/^T/, "t");
          const message = `${describeObject(object)} refers to ${name}, which isn't on the slide.`;
          yield { slideIndex, buildIndex, message };
        }
      }
    };

    for (const object of objectState.keys()) {
      yield* findMissingReferences(object, 0);
    }
    for (const [index, animations] of slide.animations.entries()) {
      for (const animation of getAnimationParts(animations)) {
        if (animation.type === AnimationType.PAUSE || isVariable(animation.object)) {
          continue;
        }
        const { object, props } = animation;
        if (!objectState.has(object)) {
          const message = `${describeObject(object)} is animated, but it isn't on the slide.`;
          yield { slideIndex, buildIndex: index + 1, message };
        }
        // What the object refers to without the animation was found already
        const changed = { ...object, ...{ from: null, to: null }, ...props } as SlideObject;
        yield* findMissingReferences(changed, index + 1);
      }
    }
  }
}

/** Finds links to slides that don't exist, and to addresses like `example.com` that aren't whole. */
function* findBrokenLinks(presentation: Presentation): Generator<PresentationProblem> {
  // Objects are listed again each time they change, like when they move
  const reported = new Set<unknown>();
  for (const [slideIndex, objects] of getObjectsBySlide(presentation).entries()) {
    for (const object of objects) {
      for (const { link } of [object, ...getLinkedUnits(object)]) {
        if (link == null || isLiveValue(link)) {
          continue;
        }
        const problem =
          typeof link !== "string"
            ? findSlideIndex(presentation.slides, link.slide) === -1 &&
              `slide ${JSON.stringify(link.slide)}, which isn't in the presentation.`
            : getUsableLink(link) === null
              ? `"${link}", which isn't a web address.`
              : link.startsWith("#")
                ? `"${link}", which opens the presentation again. For a slide, use { slide: "Title" }.`
                : getProtocol(link) === null &&
                  !/^[/.?]/.test(link) &&
                  `"${link}", which needs to start with https:// to be a web address.`;
        const id = typeof link === "string" ? `${slideIndex} ${object.objectType} ${link}` : link;
        if (problem !== false && !reported.has(id)) {
          reported.add(id);
          yield { slideIndex, message: `${describeObject(object)} links to ${problem}` };
        }
      }
    }
  }
}

/** Objects with the same key are matched in order, which might not be what the slides mean. */
function* findDuplicateKeys(presentation: Presentation): Generator<PresentationProblem> {
  for (const [slideIndex, slide] of getShownSlides(presentation).entries()) {
    const lists: (readonly SlideObject[])[] = [slide.objects];
    for (const objects of lists) {
      const keys = new Set<string>();
      for (const object of new Set(objects)) {
        const { key } = object;
        if (key != null && keys.has(key)) {
          const message = `More than one object has the key "${key}", so a transition might match the wrong ones.`;
          yield { slideIndex, message };
        }
        if (key != null) {
          keys.add(key);
        }
        lists.push(...getContentLists(object, object).map(({ to }) => to));
      }
    }
  }
}

function* findDuplicateShortcuts(presentation: Presentation): Generator<PresentationProblem> {
  const buildByShortcut = new Map<string, string>();
  for (const [slideIndex, slide] of presentation.slides.entries()) {
    const builds = [[slide], ...slide.animations.map(getAnimationParts)];
    for (const [buildIndex, shortcutSources] of builds.entries()) {
      const build = getBuildLabel(slide, slideIndex, buildIndex);
      for (const key of shortcutSources.flatMap(({ shortcut }) => shortcut ?? [])) {
        const previousBuild = buildByShortcut.get(key);
        if (previousBuild !== undefined && previousBuild !== build) {
          const message = `Shortcut "${key}" is used by both ${previousBuild} and ${build}.`;
          yield { slideIndex: null, message };
        }
        buildByShortcut.set(key, build);
      }
    }
  }
}

/** A slide's builds that run past its duration are cut off in videos. */
function* findLongBuilds(presentation: Presentation): Generator<PresentationProblem> {
  const getSeconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(2)} s`;
  for (const [slideIndex, slide] of presentation.slides.entries()) {
    const transitionDuration = getSlideTransitionDuration(presentation, slideIndex);
    const buildsDuration = transitionDuration + getSlideBuildsDuration(slide);
    if (slide.duration !== null && buildsDuration > slide.duration) {
      const message =
        `The slide lasts ${getSeconds(slide.duration)}, but its ` +
        `${transitionDuration > 0 ? "transition and builds" : "builds"} take ` +
        `${getSeconds(buildsDuration)}, so they're cut off in videos.`;
      yield { slideIndex, message };
    }
  }
}

/** A soundtrack can't start before the audio does, so it would be out of time with the slides. */
function* findSoundtrackProblems({ soundtrack }: Presentation): Generator<PresentationProblem> {
  if (soundtrack !== null && soundtrack.start < 0) {
    const message =
      `The soundtrack starts at ${soundtrack.start} ms, but it must start at 0 or more, so ` +
      "it's played from the beginning instead, out of time with the slides.";
    yield { slideIndex: null, message };
  }
}

/** Returns what to call a slide or one of its builds, like `Slide 2 (Results), build 1`. */
export function getBuildLabel({ title }: Slide, slideIndex: number, buildIndex: number): string {
  const slideLabel = `Slide ${slideIndex + 1}${title === "" ? "" : ` (${title})`}`;
  return buildIndex === 0 ? slideLabel : `${slideLabel}, build ${buildIndex}`;
}
