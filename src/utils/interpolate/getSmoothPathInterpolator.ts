import { getPathMorph } from "../../morph/pathMorph";
import { Interpolator } from "../../types/Interpolator";

/**
 * Returns an interpolator that turns one path into another. Animating a `Path` object's `path` does
 * this by itself, so it's only needed for other properties that hold a path.
 */
export function getSmoothPathInterpolator(
  fromPath: string,
  toPath: string,
  /** @deprecated Outlines are exact now, instead of being made of short lines */
  _maxSegmentLength?: number,
): Interpolator<string> {
  const morph = getPathMorph(fromPath, toPath, true);
  return {
    check: (value: unknown): value is string => {
      return typeof value === "string";
    },
    interpolate: (_fromPath: string, to: string, proportion: number): string => {
      return morph === null ? to : morph(proportion);
    },
  };
}
