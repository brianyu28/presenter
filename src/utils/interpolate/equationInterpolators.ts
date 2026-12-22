import { Interpolator } from "../../types/Interpolator";

/** An interpolator for LaTeX that says how to draw an equation partway through changing. */
interface EquationInterpolator extends Interpolator<string> {
  readonly equationChange: "fade";
}

/**
 * Changes an equation by fading out the old one and then fading in the new one, instead of moving
 * the parts that they share. Pass it in an animation's `interpolators`.
 */
export const fadeEquation: EquationInterpolator = {
  equationChange: "fade",
  check: (value, propertyName): value is string =>
    propertyName === "latex" && typeof value === "string",
  // Equations keep what they're changing from as well, so that both can be drawn
  interpolate: (from, to, proportion) => (proportion > 0 ? to : from),
};

/**
 * Whether an interpolator is `fadeEquation`. A presentation can have a different copy of it than
 * what's exporting the presentation, so it's told apart by what's in it.
 */
export function isFadeEquation(interpolator: Interpolator<unknown>): boolean {
  return (interpolator as Partial<EquationInterpolator>).equationChange === "fade";
}
