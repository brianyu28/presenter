import { mix } from "../../morph/contours";
import { Color } from "../../types/Color";
import { LinearGradient } from "../../types/LinearGradient";
import { clamp } from "../core/clamp";
import { interpolateColor } from "../interpolate/interpolateColor";

/** A color that's at one place along a gradient, from 0 at its start to 1 at its end. */
export interface ColorStop {
  readonly color: Color;
  readonly position: number;
}

/** How many parts a gradient has between two colors that aren't equally see-through. */
const FADE_STEPS = 12;

/** Returns where each of a gradient's colors is, in order. */
export function getColorStops({ colors, stops }: LinearGradient): ColorStop[] {
  let last = 0;
  return colors.map((color, index) => {
    // Easings can overshoot, which would put a stop past the end or the one before it
    last = clamp(stops?.[index] ?? index / Math.max(1, colors.length - 1), last, 1);
    return { color, position: last };
  });
}

/**
 * Returns the stops of a gradient partway through becoming another. The same number of colors turn
 * into each other in order. Otherwise, there are stops wherever either of them has one.
 */
export function blendColorStops(
  from: readonly ColorStop[],
  to: readonly ColorStop[],
  progress: number,
): ColorStop[] {
  if (from.length !== to.length) {
    const positions = [...new Set([...from, ...to].map(({ position }) => position))].sort(
      (a, b) => a - b,
    );
    const sample = (stops: readonly ColorStop[]) =>
      positions.flatMap((position) =>
        getColorsAt(stops, position).map((color) => ({ color, position })),
      );
    return blendColorStops(sample(from), sample(to), progress);
  }
  return from.map(({ color, position }, index) => ({
    color: interpolateColor.interpolate(color, to[index]!.color, progress),
    position: mix(position, to[index]!.position, progress),
  }));
}

/** Returns the colors just before and after a place along a gradient, which differ at a hard edge. */
function getColorsAt(stops: readonly ColorStop[], position: number): [Color, Color] {
  const next = stops.find((stop) => stop.position >= position) ?? stops.at(-1)!;
  const previous = stops.filter((stop) => stop.position <= position).at(-1) ?? stops[0]!;
  if (next.position <= position || previous.position >= position) {
    return [next.color, previous.color];
  }
  const progress = (position - previous.position) / (next.position - previous.position);
  const { color } = mixStops(previous, next, progress);
  return [color, color];
}

/**
 * Adds stops wherever a gradient gets more or less see-through, so that a color fades out without
 * getting darker. Canvases mix in the color of something clear, which is black for `Color.TRANSPARENT`.
 */
export function withEvenFades(stops: readonly ColorStop[]): ColorStop[] {
  return stops.flatMap((stop, index) => {
    const next = stops[index + 1];
    return next === undefined || next.color.alpha === stop.color.alpha
      ? [stop]
      : Array.from({ length: FADE_STEPS + 1 }, (_, step) =>
          mixStops(stop, next, step / FADE_STEPS),
        );
  });
}

/** Returns what's between two stops, where a color counts for less the more see-through it is. */
function mixStops(from: ColorStop, to: ColorStop, progress: number): ColorStop {
  const alpha = mix(from.color.alpha, to.color.alpha, progress);
  // Something clear has the color of what's next to it
  const weight = alpha === 0 ? 1 - progress : (to.color.alpha * progress) / alpha;
  return {
    color: { ...interpolateColor.interpolate(from.color, to.color, weight), alpha },
    position: mix(from.position, to.position, progress),
  };
}
