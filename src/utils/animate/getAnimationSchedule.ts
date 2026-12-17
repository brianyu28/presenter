import { Animate } from "../../types/Animate";
import { AnimationType } from "../../types/AnimationType";
import { SlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { Update } from "../../types/Update";
import { assertNever } from "../core/assertNever";

export interface ScheduledAnimation {
  readonly animation: Animate<SlideObject> | Update<SlideObject>;

  /** When the animation starts, not including its own delay, in milliseconds into the build. */
  readonly startTime: number;

  /** When the object starts to change, after the animation's delay, in milliseconds into the build. */
  readonly changeTime: number;

  /** When the animation is complete, in milliseconds into the build. */
  readonly endTime: number;
}

/**
 * Returns when each change in a build happens, ordered by when the object starts to change. With
 * delays, that can differ from the order they're written in. Changes that start at the same time
 * stay in the order they're written in.
 */
export function getAnimationSchedule(slideAnimation: SlideAnimation): ScheduledAnimation[] {
  const animations = Array.isArray(slideAnimation) ? slideAnimation : [slideAnimation];
  const schedule: ScheduledAnimation[] = [];
  let startTime = 0;

  for (const animation of animations) {
    switch (animation.type) {
      case AnimationType.ANIMATE: {
        const changeTime = startTime + animation.delay;
        const endTime = changeTime + animation.duration;
        schedule.push({ animation, startTime, changeTime, endTime });
        if (animation.block) {
          startTime = endTime;
        }
        break;
      }
      case AnimationType.UPDATE: {
        const changeTime = startTime + animation.delay;
        schedule.push({ animation, startTime, changeTime, endTime: changeTime });
        break;
      }
      case AnimationType.PAUSE:
        startTime += animation.duration;
        break;
      default:
        assertNever(animation);
    }
  }

  return schedule.sort((a, b) => a.changeTime - b.changeTime);
}
