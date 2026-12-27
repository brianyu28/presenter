import { getLiveProps, resolveLiveProps } from "../../live/values/resolveLiveValues";
import type { Line } from "../../objects/Line";
import { Animate, MorphObjects } from "../../types/Animate";
import { AnimationType } from "../../types/AnimationType";
import { ObjectType } from "../../types/ObjectType";
import { SlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { clamp } from "../core/clamp";
import { interpolate } from "../interpolate/interpolate";
import { getLineChange, isLine } from "../objects/line/connectedLines";
import { getObjectKind } from "../objects/objectKinds";
import { getAnimationSchedule, ScheduledAnimation } from "./getAnimationSchedule";
import { getMorphObjects, morphObject } from "./morphState";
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
  // The state before the build is only needed when an object is attached to another, or detached, or
  // while one morphs into another
  const needsStartState = schedule.some(
    ({ animation }) =>
      ["parent", "from", "to"].some((key) => key in animation.props) ||
      (buildTime !== null && getMorphObjects(animation) !== undefined),
  );
  const build: Build = {
    schedule,
    startState: needsStartState ? new Map(objectState) : objectState,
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
    const {
      animation: { object },
      changeTime,
    } = build.schedule[index]!;
    if (buildTime !== null && changeTime > buildTime) {
      // We've reached the current build time, so no more state to update.
      break;
    }

    let currentObject = objectState.get(object);
    if (currentObject === undefined) {
      continue;
    }
    const animation = completeChange(currentObject, build, index);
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
    const { morph } = animation;
    if (morph !== undefined) {
      const morphed = morphObject(
        currentObject,
        animation,
        morph,
        proportion,
        // Every part starts from how the objects were before any of them
        () => getStateBefore(build, getFirstPart(build, morph)),
      );
      objectState.set(animation.object, morphed);
      continue;
    }
    objectState.set(
      animation.object,
      animateWithLiveValues(currentObject, animation, animation.easing(proportion), proportion),
    );
  }
}

/** Returns one of a build's changes, along with other properties that have to change with it. */
function completeChange(object: SlideObject, build: Build, index: number) {
  const { animation } = build.schedule[index]!;
  const { props } = animation;
  if (object.objectType === ObjectType.TEXT && "text" in props && !("value" in props)) {
    // The text replaces the number that's shown, which would hide it otherwise
    return { ...animation, props: { ...props, value: null } };
  }
  if (isLine(object) && ("from" in props || "to" in props)) {
    const change = getLineChange(object, props as Partial<Line>, () =>
      getStateBefore(build, index),
    );
    return { ...animation, props: change as typeof props };
  }
  return animation;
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

/** Returns the index of the first of a build's changes that's part of a morph. */
function getFirstPart({ schedule }: Build, morph: MorphObjects): number {
  return schedule.findIndex(({ animation }) => getMorphObjects(animation) === morph);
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
  const kept = Object.fromEntries(
    Object.entries(liveObjectProps ?? {}).filter(([key]) => !(key in animation.props)),
  );
  if (proportion < 1) {
    return { ...animated, ...kept } as SlideObject;
  }
  return { ...animated, ...kept, ...liveProps } as SlideObject;
}

/** Returns the state of an object partway through an animation. */
export function animateObject(
  object: SlideObject,
  { interpolators, props }: Animate<SlideObject>,
  proportion: number,
): SlideObject {
  const animate = getObjectKind(object)?.animate ?? interpolate;
  return animate(object, props as Partial<SlideObject>, proportion, interpolators);
}

/** Returns how much of an animation is complete, in [0, 1], given the time since it started. */
export function getAnimationProportion(time: number, duration: number): number {
  // Animations without a duration finish as soon as they start
  if (duration <= 0) {
    return time >= 0 ? 1 : 0;
  }

  return clamp(time / duration, 0, 1);
}
