import type { ObjectEventHandler } from "./ObjectEvent";
import { ObjectType } from "./ObjectType";

export interface SlideObject {
  /**
   * A screen-reader description included while the object is visible. An empty one leaves the object
   * out, along with its `onClick` or `onDrag`.
   */
  readonly description: string | null;
  /**
   * Says that objects on consecutive slides are the same thing, so that a `MatchTransition` moves
   * one to the other, or morphs it if they're different kinds of objects. It should be unique
   * within its slide, or within the group that it's in.
   */
  readonly key?: string | null;
  readonly objectType: string;
  /**
   * Called when the object is clicked or tapped, or anything in it is, often to change a `Variable`.
   * It isn't called while a build is playing.
   */
  readonly onClick?: ObjectEventHandler | null;
  /** Called as the object is dragged, for each place that the pointer goes. */
  readonly onDrag?: ObjectEventHandler | null;
  readonly opacity: number;
  /**
   * How far it's turned clockwise around its center, in degrees. A `Group` turns around a point of
   * its own, and objects in 3D scenes have `rotationX`, `rotationY` and `rotationZ` instead.
   */
  readonly rotation: number;
  /**
   * How much it's enlarged, from its anchor if it has one, or else from its center, like an
   * `Outline`.
   */
  readonly scale: number;
}

export function SlideObject<T>(props: Partial<SlideObject> & T): SlideObject & T {
  return {
    description: null,
    objectType: ObjectType.SLIDE_OBJECT,
    opacity: 1,
    rotation: 0,
    scale: 1,
    ...props,
  };
}
