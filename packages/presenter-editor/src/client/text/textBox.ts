import { isColor, isGradient } from "../values";

/** The parts of a text object that say whether it has a box, and where its text goes in it. */
export interface TextBoxValues {
  readonly backgroundColor?: unknown;
  readonly borderColor?: unknown;
  readonly borderWidth?: unknown;
  readonly height?: unknown;
  readonly paddingX?: unknown;
  readonly paddingY?: unknown;
  readonly verticalAlignment?: unknown;
}

/**
 * Whether text has a box of its own: one that's drawn, or one with a fixed height. Text with a box is
 * resized by its box. Text without one is resized and measured by its letters, as it always was.
 */
export function hasTextBox(text: TextBoxValues): boolean {
  const isShown = (fill: unknown): boolean =>
    isGradient(fill) ? fill.colors.some(isShown) : isColor(fill) && fill.alpha > 0;
  return (
    isShown(text.backgroundColor) ||
    (Number(text.borderWidth ?? 0) > 0 && isShown(text.borderColor)) ||
    typeof text.height === "number"
  );
}

/** Where text goes in its box, in the box's own pixels. */
export function getTextBoxPadding(text: TextBoxValues): {
  readonly x: number;
  readonly y: number;
  /** How far down the space that the text doesn't need it goes, from 0 to 1 */
  readonly verticalFraction: number;
} {
  const fraction = { top: 0, middle: 0.5, bottom: 1 }[String(text.verticalAlignment)] ?? 0;
  return {
    x: Number(text.paddingX ?? 0),
    y: Number(text.paddingY ?? 0),
    // A box that's as tall as its text has the same space above and below it
    verticalFraction: typeof text.height === "number" ? fraction : 0.5,
  };
}
