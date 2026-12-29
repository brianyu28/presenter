import { ThreeObjectType } from "../3d/objects/ThreeObjectType";
import { LiveProps } from "../live/values/LiveValue";
import { Text } from "../objects/Text";
import type { TextTarget } from "../text/findText";
import { BoundingBox } from "../types/BoundingBox";
import { Interpolator } from "../types/Interpolator";
import { ObjectLoader } from "../types/ObjectLoader";
import { ObjectType } from "../types/ObjectType";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";
import { Weighted } from "./weighted";

/** Where an object keeps its definition. Shared between copies of Presenter.js, and kept by spreads. */
export const OBJECT_DEFINITION = Symbol.for(
  "presenter.objectDefinition",
) as unknown as "~presenter.objectDefinition"; // Typed as a string for the same reason as `LIVE_VALUE`

/** The key that renderers draw computed objects with, in their maps of object renderers. */
export const COMPUTED_OBJECT_RENDERER = "ComputedObject";

/** A property that's partway through changing from one value to another. */
export interface Transition<T> {
  readonly from: T;
  readonly to: T;
  /** How far the change is, from 0 to 1, after easing. */
  readonly progress: number;
}

/** A box around a phrase, or part of one. */
export interface PhraseBounds extends BoundingBox {
  /** How far the box is turned around its center, in degrees, if the text is. */
  readonly rotation: number;
}

/** What a computed object's `draw` function can use, besides the object itself. */
export interface ComputedObjectContext<P> {
  /** The size of the slide. */
  readonly slideSize: Size;

  /**
   * While a property is changing, returns where it's changing from and to, and how far along it
   * is. Returns `null` when it isn't changing. Works for every property, whether or not it's
   * listed in `discrete`.
   */
  transition<K extends keyof (P & SlideObject)>(key: K): Transition<(P & SlideObject)[K]> | null;

  /**
   * Returns the layouts that the object is between while any of `keys` change, like 70% of the one
   * before and 30% of the one after, or its only layout if none are. Blending them by weight keeps
   * things moving smoothly, even if animations that overlap change different keys, which `blend`,
   * `matchParts` and `getPresence` help with. List `keys` in `discrete` too if they include numbers.
   */
  layouts<T>(keys: readonly (keyof P)[], getLayout: (props: P) => T): readonly Weighted<T>[];

  /** Measures the size of a text object's box, as it would be drawn. */
  measureText(text: Text): Size;

  /**
   * Returns where an object is drawn, in the coordinates of the object it's in. For an object on
   * the slide, like one passed in as a property, this is where it is now, partway through any
   * animations. Returns `null` for objects whose size isn't known, like an image or equation that's
   * loading.
   *
   * It's for laying objects out, so it ignores rotation, and turning an object doesn't move the ones
   * next to it. To draw something around an object, use `boundsAround`.
   */
  boundsOf(object: SlideObject): BoundingBox | null;

  /**
   * Returns the box around an object on the slide, or a list of them, as they are now. It's in the
   * coordinates of the object being drawn, even if they're in groups somewhere else. Returns `null`
   * if none of their sizes are known.
   */
  boundsAround(objects: SlideObject | readonly SlideObject[]): BoundingBox | null;

  /**
   * Returns the boxes around a phrase in a text object, with one for each line that it's on. They're
   * in the coordinates of the object being drawn, even if the text is in a group somewhere else.
   * Without a `target`, returns boxes around all of the text.
   */
  boundsOfPhrase(text: Text, target?: TextTarget | null): PhraseBounds[];

  /** Returns how an object on the slide is now, partway through any animations. */
  stateOf<T extends SlideObject>(object: T): T;

  /**
   * Remembers what an expensive calculation returns, like highlighting code, until any of `deps`
   * change. `key` tells apart the calculations in one object. A computed object made in here, rather
   * than anew each time, can remember what it draws too.
   */
  memo<T>(key: string, deps: readonly unknown[], calculate: () => T): T;
}

/** How to make and draw a kind of computed object. */
export interface ObjectDefinition<P extends object> {
  /** The name of this kind of object, which is its `objectType`. Built-in names can't be used. */
  readonly type: string;

  /**
   * Values for the properties that aren't given when an object is made. Every object can be turned
   * with `rotation` and enlarged with `scale`, so if `draw` uses either itself, it goes here too.
   */
  readonly defaults: P;

  /**
   * Returns the objects to draw for an object as it is now, which Presenter.js calls whenever it
   * draws the object. The objects are drawn in the coordinates that the object is in.
   *
   * It should return the same objects for the same object, since exports can draw any moment of a
   * presentation in any order.
   */
  readonly draw: (object: ComputedObject<P>, ctx: ComputedObjectContext<P>) => SlideObject[];

  /**
   * Describes an object as it is now, for people using screen readers, like "Bar chart. Phones: 42,
   * Laptops: 55." It's read out while the object is visible, unless the object has a `description`
   * of its own. Without this, text that `draw` returns isn't read out. With it, objects passed in as
   * properties aren't described separately, so this should include them.
   */
  readonly describe?: (object: ComputedObject<P>) => string;

  /**
   * An optional shortcut: number, color and gradient properties that `draw` should
   * see at the value they're changing to, rather than blended partway.
   *
   * While an object animates, its number, color and gradient properties are
   * blended, along with any that `interpolators` blends, and every other property is
   * already at its new value. That suits most properties, but not numbers that
   * only make sense whole. Listing them here means `draw` can read them plainly
   * and still find where they're changing from with `ctx.transition`.
   *
   * Leaving them out works too: `draw` then reads the value they're changing to
   * itself, as `ctx.transition("value")?.to ?? obj.value`. Listing other
   * properties, like text or arrays, changes nothing, since they're never
   * blended.
   */
  readonly discrete?: readonly (keyof P & string)[];

  /**
   * Properties that refer to objects elsewhere on the slide, like the text that a highlight is
   * behind. Any other objects in its properties count as being inside it.
   */
  readonly references?: readonly (keyof P & string)[];

  /** Ways to blend this kind of object's properties, which are tried before the built-in ones. */
  readonly interpolators?: Interpolator<any>[];

  /**
   * What this kind of object needs to load before it can be drawn, like a package that's only
   * imported when used. Presentations load it before they start, and redraw when it's ready.
   */
  readonly loader?: ObjectLoader & { readonly load: () => Promise<unknown> };
}

/** An object whose drawing comes from its definition's `draw` function. */
export type ComputedObject<P extends object> = SlideObject &
  P & {
    readonly objectType: string;
    readonly [OBJECT_DEFINITION]: ObjectDefinition<P>;
  };

/** Makes an object of a kind made with `defineObject`. */
export type ComputedObjectConstructor<P extends object> = ((
  props?: LiveProps<P & Omit<SlideObject, "objectType">> | null,
) => ComputedObject<P>) & {
  /** How this kind of object is drawn. */
  readonly definition: ObjectDefinition<P>;
};

const BUILT_IN_TYPES: ReadonlySet<string> = new Set([
  ...Object.values(ObjectType),
  ...Object.values(ThreeObjectType),
]);

/**
 * Defines a new kind of object, drawn by a function of its properties. Animations change the
 * object's properties like any other object's, and `draw` turns them into the objects to show.
 */
export function defineObject<P extends object>(
  definition: ObjectDefinition<P>,
): ComputedObjectConstructor<P> {
  if (BUILT_IN_TYPES.has(definition.type)) {
    // It would be drawn as the built-in kind instead
    throw new Error(
      `defineObject can't use the type "${definition.type}", which is a built-in object's. Choose another name.`,
    );
  }
  const create = (props: LiveProps<P & Omit<SlideObject, "objectType">> | null = null) =>
    SlideObject({
      ...definition.defaults,
      ...(defined(props) as typeof props),
      objectType: definition.type,
      [OBJECT_DEFINITION]: definition,
    }) as unknown as ComputedObject<P>;
  return Object.assign(create, { definition });
}

/** Whether an object is drawn by a definition made with `defineObject`. */
export function isComputedObject(object: unknown): object is ComputedObject<object> {
  return typeof object === "object" && object !== null && OBJECT_DEFINITION in object;
}

/** Returns the definition of a computed object. */
export function getObjectDefinition<P extends object>(
  object: ComputedObject<P>,
): ObjectDefinition<P> {
  return object[OBJECT_DEFINITION];
}
