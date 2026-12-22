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
  /** The only area that the shape shows in, in its own coordinates, if part of it is cut off. */
  readonly clip?: EquationClip | undefined;
}

/** An area as the arguments of the canvas's `rect` method. */
export type EquationClip = readonly [x: number, y: number, width: number, height: number];

/**
 * A part of an equation that moves as one when the equation animates to another, such as a letter,
 * a fraction bar, or a tall bracket made of several shapes.
 */
export interface EquationPart {
  /** What the part is, like a character. Parts need the same name to match by themselves. */
  readonly name: string;
  /** Which of the layout's shapes the part is made of, by index */
  readonly shapes: readonly number[];
  /** For exponents, subscripts, limits and accents, the part they're attached to, by index */
  readonly base: number | null;
  /** The keys that the part was given with `\key`, from the outermost in */
  readonly keys: readonly EquationKey[];
}

/** A key that's given to some of an equation. */
export interface EquationKey {
  readonly name: string;
  /** Which use of the key this is, since an equation can give the same key more than once */
  readonly use: number;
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
  /** The shapes grouped into parts to animate. An equation without them can only fade. */
  readonly parts?: readonly EquationPart[] | undefined;
  /** What's wrong with the LaTeX, if it couldn't all be typeset. */
  readonly error: string | null;
}
