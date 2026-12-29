import { defined } from "../utils/core/defined";
import { Color } from "./Color";

/** Colors that blend into each other along a line across whatever they fill, from edge to edge. */
export interface LinearGradient {
  /** The way that it goes, in degrees: 0 is left to right, and 90 is top to bottom. */
  readonly angle: number;
  readonly colors: readonly Color[];
  /** Where each color is, from 0 at the start to 1 at the end. `null` spaces them out evenly. */
  readonly stops: readonly number[] | null;
}

export function LinearGradient(
  props: Partial<LinearGradient> & Pick<LinearGradient, "colors">,
): LinearGradient {
  const gradient = { angle: 0, stops: null, ...defined(props) };
  if (gradient.colors.length === 0) {
    throw new Error("A LinearGradient needs at least one color.");
  }
  if (gradient.stops !== null && gradient.stops.length !== gradient.colors.length) {
    throw new Error("A LinearGradient needs as many `stops` as it has `colors`.");
  }
  return gradient;
}
