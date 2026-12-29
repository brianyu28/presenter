import { Color } from "../../types/Color";
import { Fill } from "../../types/Fill";
import { LinearGradient } from "../../types/LinearGradient";

export function isGradient(fill: unknown): fill is LinearGradient {
  return typeof fill === "object" && fill !== null && "colors" in fill && "angle" in fill;
}

function getColors(fill: Fill): readonly Color[] {
  return isGradient(fill) ? fill.colors : [fill];
}

/** Whether any of a fill can be seen. */
export function isVisible(fill: Fill): boolean {
  return getColors(fill).some(({ alpha }) => alpha > 0);
}

/** Whether nothing behind a fill can be seen. */
export function isOpaque(fill: Fill): boolean {
  return getColors(fill).every(({ alpha }) => alpha === 1);
}
