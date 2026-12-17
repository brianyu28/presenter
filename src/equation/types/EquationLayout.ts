/** A 2D transform, as the arguments of the canvas's `transform` method. */
export type EquationTransform = readonly [
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
];

/** Paint for a shape: a CSS color, `null` for none, or `"currentColor"` for the equation's color. */
export type EquationPaint = string | null;

/** One shape of a typeset equation, such as a glyph or a fraction bar. */
export interface EquationShape {
  readonly transform: EquationTransform;
  /** SVG path data, for every shape except text. */
  readonly path: string | null;
  /** Text that the equation's font has no glyphs for, drawn with a system font instead. */
  readonly text: EquationText | null;
  readonly fill: EquationPaint;
  readonly stroke: EquationPaint;
  readonly strokeWidth: number;
}

export interface EquationText {
  readonly content: string;
  /** A CSS font, such as `italic 884px serif` */
  readonly font: string;
}

/**
 * The shapes of a typeset equation. Positions are in thousandths of an em, with y increasing
 * downward, so an equation with a font size of 100 is drawn at a tenth of its layout's size.
 */
export interface EquationLayout {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly shapes: readonly EquationShape[];
  /** What's wrong with the LaTeX, if it couldn't all be typeset. */
  readonly error: string | null;
}
