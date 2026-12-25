import { Live, LiveProps } from "../live/values/LiveValue";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";
import { defined } from "../utils/core/defined";
import type { Variable, VariableState } from "../variables/Variable";
import { AnimationType } from "./AnimationType";
import { BaseUnitSlideAnimation } from "./BaseUnitSlideAnimation";
import { SlideObject } from "./SlideObject";

export interface Update<T extends SlideObject> extends BaseUnitSlideAnimation {
  readonly type: typeof AnimationType.UPDATE;
  readonly object: T;
  readonly props: LiveProps<Omit<T, "objectType">>;
  /** Time to wait before the change, in milliseconds, like an `Animate`'s delay. */
  readonly delay: number;

  /** The property that this shows an object with, for `Show`. It works like an `Animate`'s. */
  readonly reveals?: "opacity" | "drawn";
}

export type UpdateParams<T extends SlideObject> = Partial<Omit<Update<T>, "object" | "props">>;

/** Changes an object or a `Variable`, or each one in a list, all at once. */
export function Update<T>(
  variable: Variable<T>,
  props: { readonly value: Live<NoInfer<T>> },
  updateParams?: UpdateParams<VariableState<T>>,
): Update<VariableState<T>>;
export function Update<T>(
  variables: readonly Variable<T>[],
  props: { readonly value: Live<NoInfer<T>> },
  updateParams?: UpdateParams<VariableState<T>> & StaggerParams,
): Update<VariableState<T>>[];
export function Update<T extends SlideObject>(
  object: T,
  props: LiveProps<Omit<T, "objectType">>,
  updateParams?: UpdateParams<T>,
): Update<T>;
export function Update<T extends SlideObject>(
  objects: readonly T[],
  props: LiveProps<Omit<T, "objectType">>,
  updateParams?: UpdateParams<T> & StaggerParams,
): Update<T>[];
export function Update<T extends SlideObject>(
  target: T | readonly T[],
  props: LiveProps<Omit<T, "objectType">>,
  updateParams: UpdateParams<T> & StaggerParams = {},
): Update<T> | Update<T>[] {
  return animateEach(target, updateParams, (object, params: UpdateParams<T>) => ({
    type: AnimationType.UPDATE,
    delay: 0,
    isKey: false,
    notes: null,
    object,
    props,
    shortcut: null,
    ...defined(params),
  }));
}
