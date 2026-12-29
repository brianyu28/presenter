import { Text } from "../objects/Text";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { Fill } from "../types/Fill";
import { DEFAULT_VERTICAL_ALIGNMENT, VerticalAlignment } from "../types/VerticalAlignment";
import { isVisible } from "../utils/gradient/fill";

export interface TextBoxStyle {
  readonly backgroundColor: Fill;
  readonly borderColor: Color;
  readonly borderWidth: number;
  readonly cornerRadius: number;
  readonly height: number | null;
  readonly paddingX: number;
  readonly paddingY: number;
  readonly verticalAlignment: VerticalAlignment;
}

/**
 * Returns how text's box looks. Text from libraries created before text had boxes might omit these
 * properties, even though the current type requires them, and then has no box.
 */
export function getTextBoxStyle(text: Text): TextBoxStyle {
  return {
    backgroundColor: text.backgroundColor ?? Color.TRANSPARENT,
    borderColor: text.borderColor ?? DEFAULT_COLOR,
    borderWidth: text.borderWidth ?? 0,
    cornerRadius: text.cornerRadius ?? 0,
    height: text.height ?? null,
    paddingX: text.paddingX ?? 0,
    paddingY: text.paddingY ?? 0,
    verticalAlignment: text.verticalAlignment ?? DEFAULT_VERTICAL_ALIGNMENT,
  };
}

/** Whether text's box is drawn, rather than only taking up space. */
export function isTextBoxVisible({
  backgroundColor,
  borderColor,
  borderWidth,
}: TextBoxStyle): boolean {
  return isVisible(backgroundColor) || (borderWidth > 0 && borderColor.alpha > 0);
}

/** How far down the space left over in a box the text goes, from 0 at the top to 1 at the bottom. */
export function getVerticalAlignmentFraction(verticalAlignment: VerticalAlignment): number {
  switch (verticalAlignment) {
    case VerticalAlignment.MIDDLE:
      return 0.5;
    case VerticalAlignment.BOTTOM:
      return 1;
    default:
      return 0;
  }
}
