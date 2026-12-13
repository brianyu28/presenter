import { Text } from "../../objects/Text";
import { AnimationType } from "../../types/AnimationType";
import { ObjectType } from "../../types/ObjectType";
import { SlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { clamp } from "../core/clamp";
import { interpolate } from "../interpolate/interpolate";
import { getTextContentLength } from "../objects/text/getTextContentLength";
import { getAnimationSchedule } from "./getAnimationSchedule";

/**
 * Mutably updates the object state to reflect the end state of the animation.
 *
 * If a build time is provided, the object state is updated to the state at that
 * time into the animation.
 *
 * @param objectState Map from original objects to current object state.
 * @param slideAnimation The animation to apply.
 * @param buildTime Optional time (in ms) into the animation to apply.
 */
export function updateObjectStateWithAnimation(
  objectState: Map<SlideObject, SlideObject>,
  slideAnimation: SlideAnimation | null,
  buildTime: number | null = null,
) {
  if (slideAnimation === null) {
    return;
  }

  for (const { animation, startTime } of getAnimationSchedule(slideAnimation)) {
    if (buildTime !== null && startTime > buildTime) {
      // We've reached the current build time, so no more state to update.
      break;
    }

    const currentObject = objectState.get(animation.object);
    if (currentObject === undefined) {
      continue;
    }

    if (animation.type === AnimationType.UPDATE) {
      const updatedObject = { ...currentObject, ...animation.props };
      objectState.set(
        animation.object,
        keepTextFullyShown(currentObject, updatedObject, animation.props),
      );
      continue;
    }

    const proportion =
      buildTime !== null
        ? getAnimationProportion(buildTime - startTime - animation.delay, animation.duration)
        : 1;
    const updatedObject = interpolate(
      currentObject,
      animation.props,
      animation.easing(proportion),
      animation.interpolators,
    );
    objectState.set(
      animation.object,
      keepTextFullyShown(currentObject, updatedObject, animation.props),
    );
  }
}

/**
 * Animations like `Text.writeOn` set a text's length to the length of its content. If that content
 * then changes to something longer, the length is extended so that the new content isn't cut off.
 */
function keepTextFullyShown(
  object: SlideObject,
  updatedObject: SlideObject,
  props: Partial<SlideObject>,
): SlideObject {
  if (!isText(object) || !isText(updatedObject) || !("text" in props) || "length" in props) {
    return updatedObject;
  }

  const { length } = object;
  if (length === null || length === 0 || length < getTextContentLength(object.text)) {
    return updatedObject;
  }
  const extendedText: Text = {
    ...updatedObject,
    length: Math.max(length, getTextContentLength(updatedObject.text)),
  };
  return extendedText;
}

function isText(object: SlideObject): object is Text {
  return object.objectType === ObjectType.TEXT;
}

/** Returns how much of an animation is complete, in [0, 1], given the time since it started. */
function getAnimationProportion(time: number, duration: number): number {
  // Animations without a duration finish as soon as they start
  if (duration <= 0) {
    return time >= 0 ? 1 : 0;
  }

  return clamp(time / duration, 0, 1);
}
