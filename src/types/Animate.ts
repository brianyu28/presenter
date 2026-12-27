import { Live, LiveProps } from "../live/values/LiveValue";
import { animateEach, StaggerParams } from "../utils/animate/animateEach";
import { defined } from "../utils/core/defined";
import type { Variable, VariableState } from "../variables/Variable";
import { AnimationType } from "./AnimationType";
import { BaseUnitSlideAnimation } from "./BaseUnitSlideAnimation";
import { DEFAULT_EASING } from "./Easing";
import { EasingFunction } from "./EasingFunction";
import { Interpolator } from "./Interpolator";
import { SlideObject } from "./SlideObject";

export interface Animate<T extends SlideObject> extends BaseUnitSlideAnimation {
  readonly type: typeof AnimationType.ANIMATE;
  readonly object: T;
  readonly props: LiveProps<Omit<T, "objectType">>;
  readonly delay: number;
  readonly duration: number;
  readonly easing: EasingFunction;

  /** Whether animation should block future animations from starting. */
  readonly block: boolean;

  /** Custom interpolators to use for performing animation. */
  readonly interpolators: Interpolator<any>[] | null;

  /**
   * The property that this shows an object with, for animations like `FadeIn`. If it's the first
   * thing on the slide to change that property, and the property is 1, it starts at 0 instead. A
   * `Morph` starts the objects that it shows hidden, whatever their opacity.
   */
  readonly reveals?: "opacity" | "drawn";

  /**
   * For each part of a `Morph`, all of the objects that it's between. The ones in `to` are drawn
   * partway from the ones in `from`, which are hidden.
   */
  readonly morph?: MorphObjects;
}

export interface MorphObjects {
  readonly from: readonly SlideObject[];
  readonly to: readonly SlideObject[];
}

export type AnimationParams<T extends SlideObject> = Partial<
  Omit<Animate<T>, "morph" | "object" | "props">
>;

/**
 * Changes an object, or each object in a list, over time. Changes speed up and slow down smoothly,
 * unless there's another `easing`. A `Variable`, or a list of them, changes in the same way, with its
 * `value`.
 */
export function Animate<T>(
  variable: Variable<T>,
  props: { readonly value: Live<NoInfer<T>> },
  animationParams?: AnimationParams<VariableState<T>> | number,
): Animate<VariableState<T>>;
export function Animate<T>(
  variables: readonly Variable<T>[],
  props: { readonly value: Live<NoInfer<T>> },
  animationParams?: (AnimationParams<VariableState<T>> & StaggerParams) | number,
): Animate<VariableState<T>>[];
export function Animate<T extends SlideObject>(
  object: T,
  props: LiveProps<Omit<T, "objectType">>,
  animationParams?: AnimationParams<T> | number,
): Animate<T>;
export function Animate<T extends SlideObject>(
  objects: readonly T[],
  props: LiveProps<Omit<T, "objectType">>,
  animationParams?: (AnimationParams<T> & StaggerParams) | number,
): Animate<T>[];
export function Animate<T extends SlideObject>(
  target: T | readonly T[],
  props: LiveProps<Omit<T, "objectType">>,
  animationParams: (AnimationParams<T> & StaggerParams) | number = {},
): Animate<T> | Animate<T>[] {
  return animateEach(target, animationParams, (object, params: AnimationParams<T>) => ({
    type: AnimationType.ANIMATE,
    object,
    props,
    delay: 0,
    duration: 1000,
    easing: DEFAULT_EASING,
    block: false,
    interpolators: null,
    isKey: false,
    notes: null,
    shortcut: null,
    ...defined(params),
  }));
}
