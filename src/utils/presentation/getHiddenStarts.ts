import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getAnimationSchedule } from "../animate/getAnimationSchedule";
import { getMorphObjects } from "../animate/morphState";

/**
 * Returns what's different about how a slide's objects start, for the ones that animations like
 * `FadeIn`, `Show` and `Draw` show. Those would do nothing to an object that's already shown, so if
 * one is the first to change its opacity, or how much of it is drawn, the object starts at 0
 * instead. A `Morph` does that for an object with any opacity, since it ends up with the one it's
 * written with.
 */
export function getHiddenStarts(slide: Slide): ReadonlyMap<SlideObject, Partial<SlideObject>> {
  const hiddenStarts = new Map<SlideObject, Partial<SlideObject>>();
  const changedKeys = new Map<SlideObject, Set<string>>();
  for (const { animation } of slide.animations.flatMap(getAnimationSchedule)) {
    const { object, props, reveals } = animation;
    const changed = changedKeys.get(object) ?? new Set();
    const isMorphed = getMorphObjects(animation) !== undefined;
    if (
      reveals !== undefined &&
      !changed.has(reveals) &&
      (isMorphed || (object as { drawn?: number } & SlideObject)[reveals] === 1)
    ) {
      hiddenStarts.set(object, { ...hiddenStarts.get(object), [reveals]: 0 });
    }
    Object.keys(props).forEach((key) => changed.add(key));
    changedKeys.set(object, changed);
  }
  return hiddenStarts;
}
