import { Animate } from "../../types/Animate";
import { AnimationType } from "../../types/AnimationType";
import { SlideAnimation, UnitSlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { Update } from "../../types/Update";
import { getAnimationParts } from "./getAnimationParts";

/** When part of a build happens, in milliseconds into the build. */
export interface AnimationTiming<T = UnitSlideAnimation> {
  readonly animation: T;
  /** When the animation starts, not including its own delay. */
  readonly startTime: number;
  /** When the object starts to change, after the animation's delay. */
  readonly changeTime: number;
  /** When the animation is complete. */
  readonly endTime: number;
}

export type ScheduledAnimation = AnimationTiming<Animate<SlideObject> | Update<SlideObject>>;

/** Returns when each part of a build happens, including its pauses, in the order they're written. */
export function getAnimationTimings(slideAnimation: SlideAnimation): AnimationTiming[] {
  let startTime = 0;
  return getAnimationParts(slideAnimation).map((animation) => {
    const changeTime = startTime + (animation.type === AnimationType.PAUSE ? 0 : animation.delay);
    const endTime = changeTime + (animation.type === AnimationType.UPDATE ? 0 : animation.duration);
    const timing = { animation, startTime, changeTime, endTime };
    // What comes after a pause or an animation that blocks waits for it to end
    if (
      (animation.type === AnimationType.PAUSE && animation.block !== false) ||
      (animation.type === AnimationType.ANIMATE && animation.block)
    ) {
      startTime = endTime;
    }
    return timing;
  });
}

/**
 * Returns when each change in a build happens, ordered by when the object starts to change. With
 * delays, that can differ from the order they're written in. Changes that start at the same time
 * stay in the order they're written in.
 */
export function getAnimationSchedule(slideAnimation: SlideAnimation): ScheduledAnimation[] {
  return getAnimationTimings(slideAnimation)
    .filter((timing): timing is ScheduledAnimation => timing.animation.type !== AnimationType.PAUSE)
    .sort((a, b) => a.changeTime - b.changeTime);
}
