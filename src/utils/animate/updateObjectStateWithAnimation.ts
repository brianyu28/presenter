import { isComputedObject } from "../../computed/defineObject";
import { animateComputedObject } from "../../computed/transitions";
import type { Equation } from "../../equation/Equation";
import { getLiveProps, resolveLiveProps } from "../../live/values/resolveLiveValues";
import { Image } from "../../objects/Image";
import { Text } from "../../objects/Text";
import { Animate } from "../../types/Animate";
import { AnimationType } from "../../types/AnimationType";
import { ObjectType } from "../../types/ObjectType";
import { SlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { clamp } from "../core/clamp";
import { interpolate } from "../interpolate/interpolate";
import { animateEquation } from "../objects/equation/equationTransition";
import { animateImage } from "../objects/image/imageSize";
import { getWrittenDecimals } from "../objects/text/formatNumber";
import {
  getCountingDecimals,
  getTextContent,
  VALUE_DECIMALS,
} from "../objects/text/getTextContent";
import { getTextContentLength } from "../objects/text/getTextContentLength";
import { getTextParagraphCount } from "../objects/text/getTextLines";
import { crossfadeTextContent, isSameTextContent } from "../objects/text/textContentChanges";
import { getAnimationSchedule, ScheduledAnimation } from "./getAnimationSchedule";
import { getParentChangeHandler } from "./parentChanges";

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

  const schedule = getAnimationSchedule(slideAnimation);
  // The state before the build is only needed when an object changes parent, so it's only copied then
  const hasParentChange = schedule.some(
    ({ animation }) =>
      "parent" in animation.props && getParentChangeHandler(animation.object.objectType) !== null,
  );
  const build: Build = {
    schedule,
    startState: hasParentChange ? new Map(objectState) : objectState,
    stateByIndex: new Map(),
  };
  applySchedule(objectState, build, schedule.length, buildTime);
}

/** A build's changes, and what's needed to find how its objects are at any moment in it. */
interface Build {
  /** Its changes, in the order that they begin */
  readonly schedule: readonly ScheduledAnimation[];
  /** How its objects are before it starts */
  readonly startState: ReadonlyMap<SlideObject, SlideObject>;
  /** How its objects are just before each change, found when a change needs it */
  readonly stateByIndex: Map<number, ReadonlyMap<SlideObject, SlideObject>>;
}

/** Applies the first `count` changes of a build to the object state, as they are at a time. */
function applySchedule(
  objectState: Map<SlideObject, SlideObject>,
  build: Build,
  count: number,
  buildTime: number | null,
): void {
  // Changes are applied in the order that they begin, which the schedule is sorted by
  for (let index = 0; index < count; index++) {
    const { animation: scheduledAnimation, changeTime } = build.schedule[index]!;
    if (buildTime !== null && changeTime > buildTime) {
      // We've reached the current build time, so no more state to update.
      break;
    }

    let currentObject = objectState.get(scheduledAnimation.object);
    if (currentObject === undefined) {
      continue;
    }
    const animation = replaceValueWithText(currentObject, scheduledAnimation);
    const parentChange = getParentChange(build, index);
    if (parentChange !== null) {
      currentObject = { ...currentObject, ...parentChange };
    }

    if (animation.type === AnimationType.UPDATE) {
      // Live values in an update stay live, and are read when the slide is drawn
      objectState.set(animation.object, { ...currentObject, ...animation.props } as SlideObject);
      continue;
    }

    const proportion =
      buildTime !== null ? getAnimationProportion(buildTime - changeTime, animation.duration) : 1;
    objectState.set(
      animation.object,
      animateWithLiveValues(currentObject, animation, animation.easing(proportion), proportion),
    );
  }
}

/** Giving a text object `text` replaces the number it shows, which would hide the text otherwise. */
function replaceValueWithText<T extends ScheduledAnimation["animation"]>(
  object: SlideObject,
  animation: T,
): T {
  if (!isText(object) || !("text" in animation.props) || "value" in animation.props) {
    return animation;
  }
  return { ...animation, props: { ...animation.props, value: null } };
}

/**
 * When a change gives an object a new parent, like a 3D mesh that's picked up, returns what moves
 * it into its new parent's space as it is when the change starts, so that it doesn't jump. The
 * change then animates it from there.
 */
function getParentChange(build: Build, index: number): Partial<SlideObject> | null {
  const { animation } = build.schedule[index]!;
  const handler = getParentChangeHandler(animation.object.objectType);
  if (handler === null || !("parent" in animation.props)) {
    return null;
  }
  const state = getStateBefore(build, index);
  const object = state.get(animation.object);
  const { parent } = animation.props as { parent: unknown };
  if (object === undefined || (object as { parent?: unknown }).parent === parent) {
    return null;
  }
  return handler(object, parent, <T extends SlideObject>(other: T) => state.get(other) as T);
}

/** Returns how a build's objects are just before one of its changes, when that change starts. */
function getStateBefore(build: Build, index: number): ReadonlyMap<SlideObject, SlideObject> {
  let state = build.stateByIndex.get(index);
  if (state === undefined) {
    const newState = new Map(build.startState);
    applySchedule(newState, build, index, build.schedule[index]!.changeTime);
    build.stateByIndex.set(index, newState);
    state = newState;
  }
  return state;
}

/**
 * Returns the state of an object partway through an animation, reading any live values first so
 * that they animate like plain ones. Once the animation finishes, live values are put back, so the
 * object keeps following them.
 */
function animateWithLiveValues(
  object: SlideObject,
  animation: Animate<SlideObject>,
  easedProportion: number,
  proportion: number,
): SlideObject {
  const liveProps = getLiveProps(animation.props);
  const liveObjectProps = getLiveProps(object);
  if (liveProps === null && liveObjectProps === null) {
    return animateObject(object, animation, easedProportion);
  }

  const animated = animateObject(
    resolveLiveProps(object),
    { ...animation, props: resolveLiveProps(animation.props) },
    easedProportion,
  );
  if (proportion < 1) {
    return animated;
  }
  const kept = Object.fromEntries(
    Object.entries(liveObjectProps ?? {}).filter(([key]) => !(key in animation.props)),
  );
  return { ...animated, ...kept, ...liveProps } as SlideObject;
}

/** Returns the state of an object partway through an animation. */
export function animateObject(
  object: SlideObject,
  { interpolators, props }: Animate<SlideObject>,
  proportion: number,
): SlideObject {
  if (isComputedObject(object)) {
    return animateComputedObject(object, props as Partial<SlideObject>, proportion, interpolators);
  }

  if (object.objectType === ObjectType.EQUATION) {
    return animateEquation(
      object as Equation,
      props as Partial<Equation>,
      proportion,
      interpolators,
    );
  }

  if (object.objectType === ObjectType.IMAGE) {
    return animateImage(object as Image, props as Partial<Image>, proportion, interpolators);
  }

  if (!isText(object)) {
    return interpolate(object, props as Partial<SlideObject>, proportion, interpolators);
  }
  return animateText(object, props as Partial<Text>, proportion, interpolators);
}

/**
 * Returns the state of a text object partway through an animation. Numbers in `value` count, and
 * other changes to what the text shows fade from the old text to the new, unless the animation has
 * its own interpolator for text.
 */
function animateText(
  object: Text,
  props: Partial<Text>,
  proportion: number,
  interpolators: Animate<SlideObject>["interpolators"],
): Text {
  if (proportion === 0) {
    return object;
  }
  const target: Text = { ...object, ...props };
  if (proportion === 1) {
    // Finished counting, so the number is rounded as usual again
    if (!("value" in props) || !(VALUE_DECIMALS in target)) {
      return target;
    }
    const settled = { ...target } as Text & { [VALUE_DECIMALS]?: number };
    delete settled[VALUE_DECIMALS];
    return settled;
  }

  const fromContent = getTextContent(object);
  const toContent = getTextContent(target);

  // A length or paragraph count of `null` shows all of the text, so animate as if it's the total
  const isLength = "length" in props;
  const isParagraphs = "paragraphs" in props;
  const from: Text = {
    ...object,
    ...(isLength && { length: object.length ?? getTextContentLength(fromContent) }),
    ...(isParagraphs && { paragraphs: object.paragraphs ?? getTextParagraphCount(fromContent) }),
  };
  // What the text shows changes below, and the rest blends
  const blendedProps: Partial<Text> = { ...props };
  delete (blendedProps as { text?: unknown }).text;
  delete (blendedProps as { value?: unknown }).value;
  delete (blendedProps as { format?: unknown }).format;
  const to: Partial<Text> = {
    ...blendedProps,
    ...(isLength && { length: props.length ?? getTextContentLength(toContent) }),
    ...(isParagraphs && { paragraphs: props.paragraphs ?? getTextParagraphCount(toContent) }),
  };
  const state = interpolate<Text>(from, to, proportion, interpolators);
  if (!("text" in props || "value" in props || "format" in props)) {
    return state;
  }

  const textInterpolator = interpolators?.find(
    (interpolator) =>
      interpolator.check(fromContent, "text") && interpolator.check(toContent, "text"),
  );
  const isCounting =
    textInterpolator === undefined &&
    typeof object.value === "number" &&
    typeof target.value === "number";
  if (isCounting) {
    // Partway through, the number has as many decimal places as the numbers it's counting between.
    // One that was already counting is counting between numbers with as many as it has.
    const fromDecimals = getCountingDecimals(object) ?? getWrittenDecimals(object.value!);
    const decimals = Math.max(
      fromDecimals,
      getWrittenDecimals(target.value!),
      isPartialFraction(object.value!, target.value!, target.format) ? 2 : 0,
    );
    return {
      ...state,
      text: target.text,
      value: object.value! + (target.value! - object.value!) * proportion,
      format: target.format,
      [VALUE_DECIMALS]: decimals,
    } as Text;
  }
  if (isSameTextContent(fromContent, toContent)) {
    return { ...state, text: target.text, value: target.value, format: target.format };
  }
  const content =
    textInterpolator !== undefined
      ? (textInterpolator.interpolate(fromContent, toContent, proportion, "text") as Text["text"])
      : crossfadeTextContent(fromContent, toContent, proportion, state.color);
  return { ...state, text: content, value: null, format: target.format };
}

/**
 * Whether a function that's writing a number could be writing it as a percentage, which would jump
 * if the number was rounded like 0.5 is. Numbers from 0 to 1 could also be counts, if both are whole.
 */
function isPartialFraction(from: number, to: number, format: Text["format"]): boolean {
  const isFraction = (value: number) => value >= 0 && value <= 1;
  const areWhole = Number.isInteger(from) && Number.isInteger(to);
  return typeof format === "function" && isFraction(from) && isFraction(to) && !areWhole;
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
