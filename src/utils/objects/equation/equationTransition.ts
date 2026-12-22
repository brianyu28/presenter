import type { Equation } from "../../../equation/Equation";
import { Animate } from "../../../types/Animate";
import { SlideObject } from "../../../types/SlideObject";
import { isFadeEquation } from "../../interpolate/equationInterpolators";
import { interpolate } from "../../interpolate/interpolate";

/** Where an equation's state keeps what it's changing from, partway through an animation. */
const TRANSITION = Symbol("presenter.equationTransition");

/** How far an equation is into changing to its `latex` from another. */
export interface EquationTransition {
  readonly from: Pick<Equation, "latex" | "display">;
  readonly progress: number;
  /** Whether to fade between them, instead of moving the parts that they share */
  readonly isFade: boolean;
}

type EquationState = Equation & { readonly [TRANSITION]?: EquationTransition };

/** Returns the change that an equation is partway through, or `null` if there isn't one. */
export function getEquationTransition(equation: Equation): EquationTransition | null {
  return (equation as EquationState)[TRANSITION] ?? null;
}

/**
 * Returns the state of an equation partway through an animation. New LaTeX is set as soon as the
 * animation starts, along with what it's changing from, for the renderer to draw what's in between.
 */
export function animateEquation(
  object: Equation,
  props: Partial<Equation>,
  proportion: number,
  interpolators: Animate<SlideObject>["interpolators"],
): Equation {
  const { display = object.display, latex = object.latex, ...blendedProps } = props;
  if (proportion === 0 || (latex === object.latex && display === object.display)) {
    return interpolate(object, props, proportion, interpolators);
  }
  if (proportion === 1) {
    const settled = { ...object, ...props } as { [TRANSITION]?: EquationTransition } & Equation;
    delete settled[TRANSITION];
    return settled;
  }

  const interpolator = interpolators?.find(
    ({ check }) => check(object.latex, "latex") && check(latex, "latex"),
  );
  const isFade = interpolator !== undefined && isFadeEquation(interpolator);
  if (interpolator !== undefined && !isFade) {
    return interpolate(object, props, proportion, interpolators);
  }
  const transition: EquationTransition = {
    from: { latex: object.latex, display: object.display },
    progress: proportion,
    isFade,
  };
  const state = interpolate<Equation>(object, blendedProps, proportion, interpolators);
  return { ...state, latex, display, [TRANSITION]: transition } as EquationState;
}
