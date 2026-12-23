import { SlideAnimation, UnitSlideAnimation } from "../../types/SlideAnimation";

/** Returns a build's animations in one list, without the lists that they're written in. */
export function getAnimationParts(slideAnimation: SlideAnimation): UnitSlideAnimation[] {
  return ([slideAnimation] as unknown[]).flat(Infinity) as UnitSlideAnimation[];
}
