import { LiveProps } from "../live/values/LiveValue";
import { Animate, AnimationParams } from "../types/Animate";
import { SlideObject } from "../types/SlideObject";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";
import { defined } from "../utils/core/defined";

/** An object whose outline can be partly drawn, like a line, a path or a chart. */
type DrawnObject = SlideObject & { readonly drawn: number };

/**
 * Draws an object, or each object in a list, from start to end. An object that a slide draws starts
 * out not drawn.
 */
export function Draw<T extends DrawnObject>(
  object: T,
  animationParams?: AnimationParams<T> | number,
): Animate<T>;
export function Draw<T extends DrawnObject>(
  objects: readonly T[],
  animationParams?: (AnimationParams<T> & StaggerParams) | number,
): Animate<T>[];
export function Draw<T extends DrawnObject>(
  target: T | readonly T[],
  animationParams: (AnimationParams<T> & StaggerParams) | number = {},
): Animate<T> | Animate<T>[] {
  return animateEach(target, animationParams, (object, params: AnimationParams<T>) =>
    Animate(object, { drawn: 1 } as unknown as LiveProps<Omit<T, "objectType">>, {
      reveals: "drawn",
      ...defined(params),
    }),
  );
}
