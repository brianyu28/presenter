import { EasingFunction } from "../types/EasingFunction";
import { clamp } from "../utils/core/clamp";

/**
 * Returns how far along a part of a change is, from 0 to 1, given how far along the whole change
 * is. Useful for showing parts of a transition one after another: `progressBetween(progress, 0,
 * 0.4)` goes from 0 to 1 during the first 40% of the change, and stays at 1 after it.
 */
export function progressBetween(
  progress: number,
  start: number,
  end: number,
  easing: EasingFunction | null = null,
): number {
  const proportion =
    end <= start ? (progress >= end ? 1 : 0) : clamp((progress - start) / (end - start), 0, 1);
  return easing === null ? proportion : easing(proportion);
}
