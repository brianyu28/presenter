import { Color } from "../../types/Color";
import { Interpolator } from "../../types/Interpolator";
import { clamp } from "../core/clamp";

export const interpolateColor: Interpolator<Color> = {
  check: (value: unknown): value is Color => {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as Color).red === "number" &&
      typeof (value as Color).green === "number" &&
      typeof (value as Color).blue === "number" &&
      typeof (value as Color).alpha === "number"
    );
  },
  interpolate: (from: Color, to: Color, proportion: number): Color => {
    const interpolateChannel = (channel: keyof Color, max: number) =>
      clamp(from[channel] + (to[channel] - from[channel]) * proportion, 0, max);

    return {
      red: Math.round(interpolateChannel("red", 255)),
      green: Math.round(interpolateChannel("green", 255)),
      blue: Math.round(interpolateChannel("blue", 255)),
      alpha: interpolateChannel("alpha", 1),
    };
  },
};
