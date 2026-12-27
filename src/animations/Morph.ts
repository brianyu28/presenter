import { Animate, AnimationParams, MorphObjects } from "../types/Animate";
import { SlideObject } from "../types/SlideObject";
import { checkListItems } from "../utils/core/checkListItems";
import { defined } from "../utils/core/defined";

export type MorphParams = Omit<AnimationParams<SlideObject>, "interpolators" | "reveals" | "type">;

/**
 * Turns an object into another one, or a list of objects into others, by moving their outlines. Any
 * objects can morph, like an equation into a circle, or text into several shapes. Ones without
 * outlines, like images, move and fade from one to the other instead.
 *
 * Every object goes in the slide's `objects`. The ones being morphed into start out hidden, without
 * needing an `opacity` of 0, and the ones that they replace are hidden from then on.
 */
export function Morph(
  from: SlideObject | readonly SlideObject[],
  to: SlideObject | readonly SlideObject[],
  params: MorphParams | number = {},
): Animate<SlideObject>[] {
  // An object listed twice is only one object
  const [fromList, toList] = [from, to].map((objects) => [
    ...new Set(Array.isArray(objects) ? objects : [objects]),
  ]) as [SlideObject[], SlideObject[]];
  const morph: MorphObjects = { from: fromList, to: toList };
  for (const objects of [morph.from, morph.to]) {
    checkListItems(objects, "a morph");
    if (objects.length === 0) {
      throw new Error("A morph needs at least one object to start from, and one to end with.");
    }
  }

  const shared = defined(typeof params === "number" ? { duration: params } : params);
  // Objects that are in both lists are still there at the end. The ones that appear are first, since
  // they start from how the others look before they're hidden.
  const objects = [...new Set([...toList, ...fromList])];
  return objects.map((object, index) => {
    const isEntering = morph.to.includes(object);
    // One that's written as hidden, for a morph to show, ends up opaque
    const opacity = isEntering ? object.opacity || 1 : 0;
    const animation = Animate(
      object,
      { opacity },
      {
        ...shared,
        // One that's also being morphed from is there from the start
        ...(isEntering && !morph.from.includes(object) && { reveals: "opacity" as const }),
        // What comes next waits for all of them, and the notes are only said once
        ...(index < objects.length - 1 && { block: false }),
        ...(index > 0 && { notes: null }),
      },
    );
    return { ...animation, morph };
  });
}
