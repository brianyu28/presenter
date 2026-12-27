import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { Animate, MorphObjects } from "../../types/Animate";
import { SlideObject } from "../../types/SlideObject";

/** Where an object's state keeps the morph that it's partway through. */
const MORPH = Symbol("presenter.morph");

/** How far an object is into being morphed from others. */
export interface MorphState extends MorphObjects {
  readonly progress: number;
  /** How the slide's objects were just before it started */
  readonly objectState: ReadonlyMap<SlideObject, SlideObject>;
  /** How opaque the object already was, if it's morphed into while it's showing */
  readonly previousOpacity: number;
}

/** Returns the objects that an animation morphs between, if it's part of a `Morph`. */
export function getMorphObjects(animation: object): MorphObjects | undefined {
  return (animation as { readonly morph?: MorphObjects }).morph;
}

/** Returns the morph that an object is partway through, or `null` if there isn't one. */
export function getMorphState(object: SlideObject): MorphState | null {
  return (object as { [MORPH]?: MorphState })[MORPH] ?? null;
}

/** Returns an object's state as it will be once it's done morphing. */
export function withoutMorph<T extends SlideObject>(object: T): T {
  if (getMorphState(object) === null) {
    return object;
  }
  const settled = { ...object } as T & { [MORPH]?: MorphState };
  delete settled[MORPH];
  return settled;
}

/** Returns the state of an object partway through its part of a `Morph`. */
export function morphObject(
  object: SlideObject,
  { easing, object: original, props }: Animate<SlideObject>,
  morph: MorphObjects,
  proportion: number,
  getStateBefore: () => MorphState["objectState"],
): SlideObject {
  // What's drawn for the others takes the place of the ones that are leaving
  const settled = { ...withoutMorph(object), ...props } as SlideObject;
  if (proportion >= 1 || !morph.to.includes(original)) {
    return settled;
  }
  const state: MorphState = {
    ...morph,
    progress: easing(proportion),
    objectState: getStateBefore(),
    previousOpacity: morph.from.includes(original) ? 0 : resolveLiveProps(object).opacity,
  };
  return { ...settled, [MORPH]: state } as SlideObject;
}
