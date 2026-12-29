import { isComputedObject } from "../../computed/defineObject";
import { getDrawingVersion, invalidateDrawings } from "../../computed/drawingVersion";
import { findDrawnObjects } from "../../computed/findDrawnObjects";
import { liveStore } from "../../live/values/liveStore";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { AnimationType } from "../../types/AnimationType";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { Slide } from "../../types/Slide";
import { SlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { atMoment } from "../../variables/getVariableMoment";
import { isVariable } from "../../variables/Variable";
import { getAnimationParts } from "../animate/getAnimationParts";
import { updateObjectStateWithAnimation } from "../animate/updateObjectStateWithAnimation";
import { getObjectChildren } from "./getObjectChildren";
import { getInitialObjectState } from "./getObjectState";
import { getShownSlides } from "./getShownSlides";

interface FoundObjects {
  readonly bySlide: readonly (readonly SlideObject[])[];
  readonly objects: readonly SlideObject[];
  readonly slides: readonly Slide[];
  readonly version: string;
}

/** Starting a presentation looks through its objects several times, for images, fonts and more. */
const found = new WeakMap<Presentation, FoundObjects>();

/**
 * Returns every object in a presentation, including nested objects and ones that computed objects
 * draw, followed by each new state that an animation leaves it in, with live values as they are now.
 * Useful for finding all of the content that a presentation can show.
 */
export function getPresentationObjects(presentation: Presentation): readonly SlideObject[] {
  return findObjects(presentation).objects;
}

/** Returns the same objects as `getPresentationObjects`, separately for each slide. */
export function getObjectsBySlide(presentation: Presentation): FoundObjects["bySlide"] {
  return findObjects(presentation).bySlide;
}

function findObjects(presentation: Presentation): FoundObjects {
  const slides = getShownSlides(presentation);
  const previous = found.get(presentation);
  if (previous?.slides === slides && previous.version === getVersion()) {
    return previous;
  }

  const bySlide = findObjectsBySlide(presentation);
  const objects = bySlide.flat();
  if (objects.some(isComputedObject)) {
    invalidateDrawings();
  }
  const current = { bySlide, objects, slides, version: getVersion() };
  found.set(presentation, current);
  return current;
}

function getVersion(): string {
  return `${getDrawingVersion()}:${liveStore.version}`;
}

function findObjectsBySlide(presentation: Presentation): SlideObject[][] {
  const { size } = presentation;
  return getShownSlides(presentation).map((slide, slideIndex) => {
    const objectState = getInitialObjectState(slide);
    // Variables are what they are once each build finishes
    const findAt = (buildIndex: number, find: () => Generator<SlideObject>) =>
      atMoment(presentation, { slideIndex, buildIndex }, () => Array.from(find()));
    const findAll = function* () {
      for (const [original, object] of objectState) {
        yield* findInObject(original, object, objectState, size);
      }
    };

    const findInBuild = function* (build: SlideAnimation) {
      let changesVariables = false;
      for (const animation of getAnimationParts(build)) {
        if (animation.type === AnimationType.PAUSE) {
          continue;
        }

        updateObjectStateWithAnimation(objectState, animation);
        const currentObject = objectState.get(animation.object);
        if (currentObject !== undefined) {
          yield* findInObject(animation.object, currentObject, objectState, size);
        }
        changesVariables ||= isVariable(animation.object);
      }
      if (changesVariables) {
        // Any object could follow them
        yield* findAll();
      }
    };

    return [
      ...findAt(0, findAll),
      ...slide.animations.flatMap((build, index) => findAt(index + 1, () => findInBuild(build))),
    ];
  });
}

/** Yields an object, and for a computed object, everything that it draws. */
function* findInObject(
  originalObject: SlideObject,
  currentObject: SlideObject,
  objectState: ReadonlyMap<SlideObject, SlideObject>,
  slideSize: Size,
): Generator<SlideObject> {
  const object = resolveLiveProps(currentObject);
  yield object;
  if (!isComputedObject(object)) {
    return;
  }
  const getCurrentObject = <T extends SlideObject>(other: T): T | undefined => {
    const state = objectState.get(other);
    return state === undefined ? undefined : (resolveLiveProps(state) as T);
  };
  const drawnObjects = findDrawnObjects(originalObject, object, { getCurrentObject, slideSize });
  yield* findInDrawnObjects(drawnObjects, objectState, slideSize);
}

/** Yields objects that a computed object drew, and what's in them, leaving out ones on the slide. */
function* findInDrawnObjects(
  objects: readonly SlideObject[],
  objectState: ReadonlyMap<SlideObject, SlideObject>,
  slideSize: Size,
): Generator<SlideObject> {
  for (const object of objects) {
    if (!objectState.has(object)) {
      yield* findInObject(object, object, objectState, slideSize);
      yield* findInDrawnObjects(getObjectChildren(object), objectState, slideSize);
    }
  }
}
