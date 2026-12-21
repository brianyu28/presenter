import { LiveProps } from "../live/values/LiveValue";
import { Animate, AnimationParams } from "../types/Animate";
import { Easing } from "../types/Easing";
import { SlideObject } from "../types/SlideObject";

export function FadeIn<T extends SlideObject>(
  object: T,
  animationParams: AnimationParams<T> | number = {},
): Animate<T> {
  return Animate(object, { opacity: 1 } as LiveProps<Omit<T, "objectType">>, {
    duration: 500,
    easing: Easing.CUBIC,
    ...(typeof animationParams === "number" ? { duration: animationParams } : animationParams),
  });
}
