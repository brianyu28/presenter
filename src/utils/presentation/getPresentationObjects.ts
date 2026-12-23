import { isComputedObject } from "../../computed/defineObject";
import { getDrawingVersion, invalidateDrawings } from "../../computed/drawingVersion";
import { findDrawnObjects } from "../../computed/findDrawnObjects";
import { liveStore } from "../../live/values/liveStore";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { AnimationType } from "../../types/AnimationType";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getAnimationParts } from "../animate/getAnimationParts";
import { updateObjectStateWithAnimation } from "../animate/updateObjectStateWithAnimation";
import { getObjectChildren } from "./getObjectChildren";
import { getInitialObjectState } from "./getObjectState";

interface FoundObjects {
  readonly objects: readonly SlideObject[];
  readonly slides: Presentation["slides"];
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
  const previous = found.get(presentation);
  if (previous?.slides === presentation.slides && previous.version === getVersion()) {
    return previous.objects;
  }

  const objects = Array.from(findObjects(presentation));
  if (objects.some(isComputedObject)) {
    invalidateDrawings();
  }
  found.set(presentation, { objects, slides: presentation.slides, version: getVersion() });
  return objects;
}

function getVersion(): string {
  return `${getDrawingVersion()}:${liveStore.version}`;
}

function* findObjects({ size, slides }: Presentation): Generator<SlideObject> {
  for (const slide of slides) {
    const objectState = getInitialObjectState(slide);
    for (const [original, object] of objectState) {
      yield* findInObject(original, object, objectState, size);
    }

    for (const animation of getAnimationParts(slide.animations)) {
      if (animation.type === AnimationType.PAUSE) {
        continue;
      }

      updateObjectStateWithAnimation(objectState, animation);
      const currentObject = objectState.get(animation.object);
      if (currentObject !== undefined) {
        yield* findInObject(animation.object, currentObject, objectState, size);
      }
    }
  }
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
