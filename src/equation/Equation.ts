import { LiveProps } from "../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";
import { MATHJAX_TYPESETTER } from "./mathjax/MathJaxTypesetter";
import { EquationTypesetter } from "./types/EquationTypesetter";

export interface Equation extends SlideObject {
  readonly objectType: typeof ObjectType.EQUATION;
  readonly anchor: Anchor;
  readonly color: Color;

  /**
   * Whether the equation is laid out as a block of its own, with full-size fractions and with
   * limits above and below sums. If `false`, it's laid out compactly, as it would be within a line
   * of text.
   */
  readonly display: boolean;

  /** Size of the equation's font, as for text. */
  readonly fontSize: number;

  /** The equation, in LaTeX's math mode, such as `\frac{1}{2}`. */
  readonly latex: string;

  /** What turns the LaTeX into shapes to draw. */
  readonly typesetter: EquationTypesetter;

  readonly x: number;
  readonly y: number;
}

export type EquationProps = LiveProps<Omit<Equation, "objectType" | "latex" | "typesetter">>;

/**
 * Creates an equation from LaTeX, which is typeset with MathJax. Write LaTeX in a raw string, like
 * ``String.raw`\frac{1}{2}` ``, so that its backslashes are kept.
 */
export function Equation(latex: string, props: EquationProps | null = null): Equation {
  return SlideObject({
    objectType: ObjectType.EQUATION,
    anchor: DEFAULT_ANCHOR,
    color: DEFAULT_COLOR,
    display: true,
    fontSize: 100,
    latex,
    typesetter: MATHJAX_TYPESETTER,
    x: 0,
    y: 0,
    ...defined(props as Partial<Equation> | null),
  });
}
