import { resolveObjectState } from "../../live/values/resolveLiveValues";
import { AnimationType } from "../../types/AnimationType";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getAnimationParts } from "../animate/getAnimationParts";
import {
  animateObject,
  updateObjectStateWithAnimation,
} from "../animate/updateObjectStateWithAnimation";
import { getHiddenStarts } from "./getHiddenStarts";
import { getObjectChildren } from "./getObjectChildren";

interface Args {
  readonly slide: Slide;
  readonly buildIndex: number;
  readonly buildTime: number | null;
}

/**
 * Returns a mapping from original object (by reference equality) to its current state.
 */
export function getObjectState(args: Args): Map<SlideObject, SlideObject> {
  const objectState = getUnresolvedObjectState(args);

  // Live values, like audience responses, are read last, once animations have set them
  resolveObjectState(objectState, animateObject);

  return objectState;
}

/** Returns the state of a slide's objects like `getObjectState`, without reading live values. */
export function getUnresolvedObjectState({
  slide,
  buildIndex,
  buildTime,
}: Args): Map<SlideObject, SlideObject> {
  const objectState = getInitialObjectState(slide);

  // Process animations that have already completed.
  const completedBuildCount = buildTime === null ? buildIndex : buildIndex - 1;
  for (let i = 0; i < completedBuildCount; i++) {
    const animation = slide.animations[i] ?? null;
    updateObjectStateWithAnimation(objectState, animation);
  }

  // Process the current animation, if any.
  if (buildTime !== null && buildIndex > 0) {
    const animation = slide.animations[buildIndex - 1] ?? null;
    updateObjectStateWithAnimation(objectState, animation, buildTime);
  }

  return objectState;
}

/**
 * Returns the state of a slide's objects before any animations. Includes objects that aren't on the
 * slide yet, but that an animation adds to a group.
 */
export function getInitialObjectState(slide: Slide): Map<SlideObject, SlideObject> {
  const objectState = new Map<SlideObject, SlideObject>();

  function addObjects(objects: SlideObject[]) {
    for (const object of objects) {
      // Custom objects can refer to objects that were already added, including each other
      if (!objectState.has(object)) {
        objectState.set(object, object);
        addObjects(getObjectChildren(object));
      }
    }
  }

  addObjects(slide.objects);
  for (const animation of getAnimationParts(slide.animations)) {
    if (animation.type !== AnimationType.PAUSE) {
      const { object, props } = animation;
      addObjects(getObjectChildren(props as Partial<SlideObject>, object as Partial<SlideObject>));
    }
  }
  for (const [object, hiddenStart] of getHiddenStarts(slide)) {
    if (objectState.has(object)) {
      objectState.set(object, { ...object, ...hiddenStart });
    }
  }

  return objectState;
}
