import { TextStyle } from "../../../types/TextStyle";
import { getTextScriptVariant } from "./getTextScriptVariant";

/** Returns the extra space after each character, in pixels. */
export function getLetterSpacingInPixels(textStyle: TextStyle): number {
  return ((textStyle.letterSpacing ?? 1) - 1) * getTextScriptVariant(textStyle).fontSize;
}
