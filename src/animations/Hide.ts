import { LiveProps } from "../live/values/LiveValue";
import { SlideObject } from "../types/SlideObject";
import { Update, UpdateParams } from "../types/Update";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";

/** Hides an object, or each object in a list, all at once. */
export function Hide<T extends SlideObject>(object: T, updateParams?: UpdateParams<T>): Update<T>;
export function Hide<T extends SlideObject>(
  objects: readonly T[],
  updateParams?: UpdateParams<T> & StaggerParams,
): Update<T>[];
export function Hide<T extends SlideObject>(
  target: T | readonly T[],
  updateParams: UpdateParams<T> & StaggerParams = {},
): Update<T> | Update<T>[] {
  return animateEach(target, updateParams, (object, params: UpdateParams<T>) =>
    Update(object, { opacity: 0 } as LiveProps<Omit<T, "objectType">>, params),
  );
}
