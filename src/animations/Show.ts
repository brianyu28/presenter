import { LiveProps } from "../live/values/LiveValue";
import { SlideObject } from "../types/SlideObject";
import { Update, UpdateParams } from "../types/Update";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";
import { defined } from "../utils/core/defined";

/**
 * Shows an object, or each object in a list, all at once. An object that a slide shows starts out
 * hidden, without needing an `opacity` of 0.
 */
export function Show<T extends SlideObject>(object: T, updateParams?: UpdateParams<T>): Update<T>;
export function Show<T extends SlideObject>(
  objects: readonly T[],
  updateParams?: UpdateParams<T> & StaggerParams,
): Update<T>[];
export function Show<T extends SlideObject>(
  target: T | readonly T[],
  updateParams: UpdateParams<T> & StaggerParams = {},
): Update<T> | Update<T>[] {
  return animateEach(target, updateParams, (object, params: UpdateParams<T>) =>
    Update(object, { opacity: 1 } as LiveProps<Omit<T, "objectType">>, {
      reveals: "opacity",
      ...defined(params),
    }),
  );
}
