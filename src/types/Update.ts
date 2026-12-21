import { LiveProps } from "../live/values/LiveValue";
import { AnimationType } from "./AnimationType";
import { BaseUnitSlideAnimation } from "./BaseUnitSlideAnimation";
import { SlideObject } from "./SlideObject";

export interface Update<T extends SlideObject> extends BaseUnitSlideAnimation {
  readonly type: typeof AnimationType.UPDATE;
  readonly object: T;
  readonly props: LiveProps<Omit<T, "objectType">>;
  /** Time to wait before the change, in milliseconds, like an `Animate`'s delay. */
  readonly delay: number;
}

export type UpdateParams<T extends SlideObject> = Partial<Omit<Update<T>, "object" | "props">>;

export function Update<T extends SlideObject>(
  object: T,
  props: LiveProps<Omit<T, "objectType">>,
  updateParams: UpdateParams<T> = {},
): Update<T> {
  return {
    type: AnimationType.UPDATE,
    delay: 0,
    isKey: false,
    notes: null,
    object,
    props,
    shortcut: null,
    ...updateParams,
  };
}
