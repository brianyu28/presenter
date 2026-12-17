import { Text } from "../../objects/Text";
import { Animate } from "../../types/Animate";
import { AnimationType } from "../../types/AnimationType";
import { ObjectType } from "../../types/ObjectType";
import { SlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { clamp } from "../core/clamp";
import { interpolate } from "../interpolate/interpolate";
import { getTextContentLength } from "../objects/text/getTextContentLength";
import { getTextParagraphCount } from "../objects/text/getTextLines";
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

  // Changes are applied in the order that they begin, which the schedule is sorted by
  for (const { animation, changeTime } of getAnimationSchedule(slideAnimation)) {
    if (buildTime !== null && changeTime > buildTime) {
      // We've reached the current build time, so no more state to update.
      break;
    }

    const currentObject = objectState.get(animation.object);
    if (currentObject === undefined) {
      continue;
    }

    if (animation.type === AnimationType.UPDATE) {
      objectState.set(animation.object, { ...currentObject, ...animation.props });
      continue;
    }

    const proportion =
      buildTime !== null ? getAnimationProportion(buildTime - changeTime, animation.duration) : 1;
    objectState.set(
      animation.object,
      animateObject(currentObject, animation, animation.easing(proportion)),
    );
  }
}

/** Returns the state of an object partway through an animation. */
function animateObject(
  object: SlideObject,
  { interpolators, props }: Animate<SlideObject>,
  proportion: number,
): SlideObject {
  const isCounted = "length" in props || "paragraphs" in props;
  if (!isText(object) || !isCounted || proportion === 0 || proportion === 1) {
    return interpolate(object, props, proportion, interpolators);
  }

  // A length or paragraph count of `null` shows all of the text, so animate as if it's the total
  const textProps = props as Partial<Text>;
  const { text = object.text } = textProps;
  const isLength = "length" in textProps;
  const isParagraphs = "paragraphs" in textProps;
  const from: Text = {
    ...object,
    ...(isLength && { length: object.length ?? getTextContentLength(object.text) }),
    ...(isParagraphs && { paragraphs: object.paragraphs ?? getTextParagraphCount(object.text) }),
  };
  const to: Partial<Text> = {
    ...textProps,
    ...(isLength && { length: textProps.length ?? getTextContentLength(text) }),
    ...(isParagraphs && { paragraphs: textProps.paragraphs ?? getTextParagraphCount(text) }),
  };
  return interpolate<Text>(from, to, proportion, interpolators);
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
