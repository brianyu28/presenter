import { Easing } from "../types/Easing";
import { EasingFunction } from "../types/EasingFunction";
import { TransitionType } from "../types/TransitionType";
import { defined } from "../utils/core/defined";

/** Moves the objects that two slides share from one slide to the next, and fades the rest. */
export interface MatchTransition {
  readonly type: typeof TransitionType.MATCH;
  /** In milliseconds */
  readonly duration: number;
  /** How matched objects move. Objects that are only on one of the slides fade evenly. */
  readonly easing: EasingFunction;
}

/**
 * A slide's `transition` that moves the objects it shares with the slide before it, from where they
 * ended up to where they start, and fades the rest. Objects match if they have the same `key`, are
 * the same object, or look exactly alike. Different kinds of objects with the same `key`, like an
 * equation and a circle, morph from one to the other.
 */
export function MatchTransition(
  props: Partial<Omit<MatchTransition, "type">> | null = null,
): MatchTransition {
  return { type: TransitionType.MATCH, duration: 1000, easing: Easing.CUBIC, ...defined(props) };
}
