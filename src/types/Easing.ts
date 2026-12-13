import { easeBackInOut, easeCubic, easeCubicIn, easeCubicOut } from "d3-ease";

import { EasingFunction } from "./EasingFunction";

// Typed explicitly so that using Presenter doesn't require types for d3-ease
export const Easing: Readonly<
  Record<"LINEAR" | "CUBIC" | "CUBIC_IN" | "CUBIC_OUT" | "BACK_IN_OUT", EasingFunction>
> = {
  LINEAR: (t: number) => t,
  CUBIC: easeCubic,
  CUBIC_IN: easeCubicIn,
  CUBIC_OUT: easeCubicOut,
  BACK_IN_OUT: easeBackInOut.overshoot(0.8),
};

export const DEFAULT_EASING: EasingFunction = Easing.LINEAR;
