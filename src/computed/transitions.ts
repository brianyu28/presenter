import { Interpolator } from "../types/Interpolator";
import { SlideObject } from "../types/SlideObject";
import { interpolate } from "../utils/interpolate/interpolate";
import { ComputedObject, getObjectDefinition, Transition } from "./defineObject";
import { Weighted } from "./weighted";

/** Where a computed object's state keeps the properties that are partway through changing. */
const TRANSITIONS = Symbol("presenter.transitions");

type Transitions = Readonly<Record<string, Change>>;

interface Change extends Transition<unknown> {
  /** Tells apart the animations that are changing an object. */
  readonly animation: object;
}

function getTransitions(object: object): Transitions | null {
  return (object as { [TRANSITIONS]?: Transitions })[TRANSITIONS] ?? null;
}

/**
 * Returns the state of a computed object partway through an animation. Every property that's
 * changing keeps where it's changing from and to, for `draw` to see. Properties listed in the
 * definition's `discrete` are set to where they're going, for `draw` to animate itself, and
 * the rest are blended like any other object's.
 */
export function animateComputedObject(
  object: ComputedObject<object>,
  props: Partial<SlideObject>,
  proportion: number,
  customInterpolators: Interpolator<any>[] | null,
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

  const definition = getObjectDefinition(object);
  const settledKeys = new Set<string>(definition.discrete ?? []);
  const transitions: Record<string, Change> = { ...previous };
  const settledProps: Record<string, unknown> = {};
  const blendedProps: Record<string, unknown> = {};
  for (const [key, to] of Object.entries(props)) {
    const from = (object as Record<string, unknown>)[key];
    transitions[key] = { from, to, progress: proportion, animation: props };
    if (settledKeys.has(key)) {
      settledProps[key] = to;
    } else {
      blendedProps[key] = to;
    }
  }

  const interpolators = [...(customInterpolators ?? []), ...(definition.interpolators ?? [])];
  return {
    ...interpolate(object, blendedProps as Partial<SlideObject>, proportion, interpolators),
    ...settledProps,
    [TRANSITIONS]: transitions,
  } as SlideObject;
}

/** Splits a computed object's state into its properties and the changes that are under way. */
export function separateTransitions<P extends object>(
  object: ComputedObject<P>,
): { props: ComputedObject<P>; transitions: Map<string, Change> } {
  const transitions = getTransitions(object);
  if (transitions === null) {
    return { props: object, transitions: new Map() };
  }
  return { props: getSettledObject(object), transitions: new Map(Object.entries(transitions)) };
}

/** Returns a computed object's state without the changes that are under way. */
export function getSettledObject<T extends object>(object: T): T {
  if (getTransitions(object) === null) {
    return object;
  }
  const props = { ...object } as T & { [TRANSITIONS]?: Transitions };
  delete props[TRANSITIONS];
  return props;
}

/**
 * Returns a computed object's properties before and after the changes to any of `keys`. What one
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
