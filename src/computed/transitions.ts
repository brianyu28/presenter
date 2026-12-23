import { Interpolator } from "../types/Interpolator";
import { SlideObject } from "../types/SlideObject";
import { interpolate } from "../utils/interpolate/interpolate";
import { ComputedObject, getObjectDefinition, Transition } from "./defineObject";
import { Weighted } from "./weighted";

/** Where an object's state keeps the properties that are partway through changing. */
const TRANSITIONS = Symbol("presenter.transitions");

type Transitions = Readonly<Record<string, Change>>;

interface Change extends Transition<unknown> {
  /** Tells apart the animations that are changing an object. */
  readonly animation: object;
}

function getTransitions(object: object): Transitions | null {
  return (object as { [TRANSITIONS]?: Transitions })[TRANSITIONS] ?? null;
}

/** Whether an object's state keeps where its properties are changing from and to. */
export function hasTransitions(object: object): boolean {
  return getTransitions(object) !== null;
}

/** Returns the state of a computed object partway through an animation. */
export function animateComputedObject(
  object: ComputedObject<object>,
  props: Partial<SlideObject>,
  proportion: number,
  customInterpolators: Interpolator<any>[] | null,
): SlideObject {
  const { discrete, interpolators } = getObjectDefinition(object);
  return animateWithTransitions(
    object,
    props,
    proportion,
    [...(customInterpolators ?? []), ...(interpolators ?? [])],
    discrete,
  );
}

/**
 * Returns the state of an object partway through an animation. Every property that's changing keeps
 * where it's changing from and to, for whatever draws the object to see. Properties in `discrete`
 * are set to where they're going, and the rest are blended like any other object's.
 */
export function animateWithTransitions(
  object: SlideObject,
  props: Partial<SlideObject>,
  proportion: number,
  interpolators: Interpolator<any>[] | null,
  discrete: readonly string[] = [],
): SlideObject {
  if (proportion === 0) {
    return object;
  }

  const previous = getTransitions(object);
  if (proportion === 1) {
    // Forget changes that this animation finished, like one that an earlier animation started
    if (previous !== null && Object.keys(props).some((key) => key in previous)) {
      const remaining = { ...previous };
      for (const key of Object.keys(props)) {
        delete remaining[key];
      }
      return { ...object, ...props, [TRANSITIONS]: remaining } as SlideObject;
    }
    return { ...object, ...props };
  }

  const settledKeys = new Set(discrete);
  const transitions: Record<string, Change> = { ...previous };
  const settledProps: Record<string, unknown> = {};
  const blendedProps: Record<string, unknown> = {};
  for (const [key, to] of Object.entries(props)) {
    const from = (object as unknown as Record<string, unknown>)[key];
    transitions[key] = { from, to, progress: proportion, animation: props };
    if (settledKeys.has(key)) {
      settledProps[key] = to;
    } else {
      blendedProps[key] = to;
    }
  }

  return {
    ...interpolate(object, blendedProps as Partial<SlideObject>, proportion, interpolators),
    ...settledProps,
    [TRANSITIONS]: transitions,
  } as SlideObject;
}

/** Splits an object's state into its properties and the changes that are under way. */
export function separateTransitions<T extends object>(
  object: T,
): { props: T; transitions: Map<string, Change> } {
  const transitions = getTransitions(object);
  if (transitions === null) {
    return { props: object, transitions: new Map() };
  }
  return { props: getSettledObject(object), transitions: new Map(Object.entries(transitions)) };
}

/** Returns an object's state without the changes that are under way. */
export function getSettledObject<T extends object>(object: T): T {
  if (getTransitions(object) === null) {
    return object;
  }
  const props = { ...object } as T & { [TRANSITIONS]?: Transitions };
  delete props[TRANSITIONS];
  return props;
}

/**
 * Returns an object's properties before and after the changes to any of `keys`. What one
 * animation changes goes together. If several overlap, each goes at its own pace, so there's a side
 * for every combination of before and after, from before all of them to after all of them.
 */
export function getSides<P extends object>(
  props: P,
  transitions: ReadonlyMap<string, Change>,
  keys: readonly (keyof P)[],
): Weighted<P>[] {
  const progressByAnimation = new Map<object, number>();
  const [before, after] = [new Map<object, Partial<P>>(), new Map<object, Partial<P>>()];
  for (const key of keys) {
    const change = transitions.get(key as string);
    if (change !== undefined) {
      const { animation, from, progress, to } = change;
      progressByAnimation.set(animation, progress);
      before.set(animation, { ...before.get(animation), [key]: from } as Partial<P>);
      after.set(animation, { ...after.get(animation), [key]: to } as Partial<P>);
    }
  }
  let sides: Weighted<P>[] = [{ value: props, weight: 1 }];
  for (const [animation, progress] of progressByAnimation) {
    sides = sides.flatMap(({ value, weight }) => [
      { value: { ...value, ...before.get(animation) }, weight: weight * (1 - progress) },
      { value: { ...value, ...after.get(animation) }, weight: weight * progress },
    ]);
  }
  return sides;
}
