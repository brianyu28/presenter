import { AnimationType } from "../types/AnimationType";
import { SlideAnimation, UnitSlideAnimation } from "../types/SlideAnimation";
import { getAnimationTimings } from "../utils/animate/getAnimationSchedule";

/**
 * Plays steps one after another, each starting when the one before it ends. A step is an animation,
 * or a list of them that play together. A `Pause` adds time between two steps, and a negative one
 * overlaps them. Anything else in the same build plays alongside the sequence.
 */
export function Sequence(steps: readonly SlideAnimation[]): UnitSlideAnimation[] {
  let start = 0;
  return steps.flatMap((step) => {
    const timings = getAnimationTimings(step);
    const animations = timings.map(({ animation, changeTime }): UnitSlideAnimation => {
      if (animation.type === AnimationType.PAUSE) {
        // Delays already include the pause, which only stays for its notes or shortcut
        return { ...animation, duration: 0 };
      }
      const delay = start + changeTime;
      return animation.type === AnimationType.ANIMATE
        ? { ...animation, delay, block: false }
        : { ...animation, delay };
    });
    start += timings.length === 0 ? 0 : Math.max(...timings.map(({ endTime }) => endTime));
    return animations;
  });
}
