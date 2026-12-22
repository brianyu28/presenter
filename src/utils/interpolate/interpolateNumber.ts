import { Interpolator } from "../../types/Interpolator";
import { clamp } from "../core/clamp";

/** Properties that can only be drawn within a certain range. */
const VALID_RANGE_BY_PROPERTY: Record<string, readonly [min: number, max: number]> = {
  arrowheadSize: [0, Infinity],
  cornerRadius: [0, Infinity],
  dashGap: [0, Infinity],
  dashLength: [0, Infinity],
  drawn: [0, 1],
  fontSize: [0, Infinity],
  fontWeight: [1, 1000],
  height: [0, Infinity],
  length: [0, Infinity],
  maxWidth: [0, Infinity],
  opacity: [0, 1],
  paragraphs: [0, Infinity],
  radius: [0, Infinity],
  strokeWidth: [0, Infinity],
  width: [0, Infinity],
};

export const interpolateNumber: Interpolator<number> = {
  check: (value: unknown): value is number => {
    return typeof value === "number";
  },
  interpolate: (from: number, to: number, proportion: number, propertyName?: string): number => {
    const value = from + (to - from) * proportion;
    const validRange = propertyName !== undefined && VALID_RANGE_BY_PROPERTY[propertyName];
    if (!validRange) {
      return value;
    }

    // Easing functions can overshoot, which shouldn't take a value out of its valid range
    const [min, max] = validRange;
    return clamp(value, Math.min(min, from, to), Math.max(max, from, to));
  },
};
