import { AnimationType } from "../../types/AnimationType";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getAnimationSchedule } from "../animate/getAnimationSchedule";

/**
 * Returns what's different about how a slide's objects start, for the ones that animations like
 * `FadeIn` and `Draw` show. Those would do nothing to an object that's already shown, so if one is
 * the first to change its opacity, or how much of it is drawn, the object starts at 0 instead.
 */
export function getHiddenStarts(slide: Slide): ReadonlyMap<SlideObject, Partial<SlideObject>> {
  const hiddenStarts = new Map<SlideObject, Partial<SlideObject>>();
  const changedKeys = new Map<SlideObject, Set<string>>();
  for (const { animation } of slide.animations.flatMap(getAnimationSchedule)) {
    const { object, props } = animation;
    const changed = changedKeys.get(object) ?? new Set();
    const reveals = animation.type === AnimationType.ANIMATE ? animation.reveals : undefined;
    if (
      reveals !== undefined &&
      !changed.has(reveals) &&
      (object as { drawn?: number } & SlideObject)[reveals] === 1
    ) {
      hiddenStarts.set(object, { ...hiddenStarts.get(object), [reveals]: 0 });
    }
    Object.keys(props).forEach((key) => changed.add(key));
    changedKeys.set(object, changed);
  }
  return hiddenStarts;
}
