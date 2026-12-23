import type { Equation } from "../../../equation/Equation";
import type { EquationLayout } from "../../../equation/types/EquationLayout";
import { Anchor } from "../../../types/Anchor";
import { Animate } from "../../../types/Animate";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { isFadeEquation } from "../../interpolate/equationInterpolators";
import { interpolate } from "../../interpolate/interpolate";
import { getBoundingBox } from "../../layout/getBoundingBox";
import { getEquationSize } from "./equationGeometry";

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

/** Returns the layout that an equation is partway through changing from, if there is one. */
export function getPreviousLayout(equation: Equation): EquationLayout | null {
  const transition = getEquationTransition(equation);
  if (transition === null) {
    return null;
  }
  const { display, latex } = transition.from;
  const typesetting = equation.typesetter.typeset(latex, display);
  return typesetting.status === "ready" ? typesetting.layout : null;
}

/** Returns the box that an equation is drawn in, or `null` until it's typeset. */
export function getEquationBounds(equation: Equation): BoundingBox | null {
  const { anchor, display, latex, typesetter, x, y } = equation;
  const typesetting = typesetter.typeset(latex, display);
  if (typesetting.status !== "ready") {
    return null;
  }
  const to = getEquationSize(equation, typesetting.layout);
  const previousLayout = getPreviousLayout(equation);
  const from = previousLayout === null ? to : getEquationSize(equation, previousLayout);
  const progress = getEquationTransition(equation)?.progress ?? 1;
  const size = Size({
    width: from.width + (to.width - from.width) * progress,
    height: from.height + (to.height - from.height) * progress,
  });
  return getBoundingBox(Position({ x, y }), anchor ?? Anchor.TOP_LEFT, size);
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
