import { LiveProps } from "../live/values/LiveValue";
import { Animate, AnimationParams } from "../types/Animate";
import { SlideObject } from "../types/SlideObject";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";
import { defined } from "../utils/core/defined";

/**
 * Fades in an object, or each object in a list. An object that a slide fades in starts out hidden,
 * without needing an `opacity` of 0.
 */
export function FadeIn<T extends SlideObject>(
  object: T,
  animationParams?: AnimationParams<T> | number,
): Animate<T>;
export function FadeIn<T extends SlideObject>(
  objects: readonly T[],
  animationParams?: (AnimationParams<T> & StaggerParams) | number,
): Animate<T>[];
export function FadeIn<T extends SlideObject>(
  target: T | readonly T[],
  animationParams: (AnimationParams<T> & StaggerParams) | number = {},
): Animate<T> | Animate<T>[] {
  return animateEach(target, animationParams, (object, params: AnimationParams<T>) =>
    Animate(object, { opacity: 1 } as LiveProps<Omit<T, "objectType">>, {
      duration: 500,
      reveals: "opacity",
      ...defined(params),
    }),
  );
}
