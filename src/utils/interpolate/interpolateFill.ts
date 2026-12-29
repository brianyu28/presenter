import { Color } from "../../types/Color";
import { Fill } from "../../types/Fill";
import { Interpolator } from "../../types/Interpolator";
import { LinearGradient } from "../../types/LinearGradient";
import { blendColorStops, getColorStops } from "../gradient/colorStops";
import { isGradient } from "../gradient/fill";
import { interpolateColor } from "./interpolateColor";

/** Blends colors, gradients, or one of each. */
export const interpolateFill: Interpolator<Fill> = {
  check: (value, propertyName): value is Fill =>
    interpolateColor.check(value, propertyName) || isGradient(value),
  interpolate: (from, to, progress) => {
    if (!isGradient(from) && !isGradient(to)) {
      return interpolateColor.interpolate(from, to, progress);
    }
    const [start, end] = [
      isGradient(from) ? from : fillGradient(to as LinearGradient, from),
      isGradient(to) ? to : fillGradient(from as LinearGradient, to),
    ];
    const stops = blendColorStops(getColorStops(start), getColorStops(end), progress);
    return LinearGradient({
      angle: start.angle + (end.angle - start.angle) * progress,
      colors: stops.map(({ color }) => color),
      stops: stops.map(({ position }) => position),
    });
  },
};

/** Returns a gradient that's all one color. */
function fillGradient(gradient: LinearGradient, color: Color): LinearGradient {
  return { ...gradient, colors: gradient.colors.map(() => color) };
}
