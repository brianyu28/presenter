import { TextStyle } from "../types/TextStyle";
import { getTextScriptVariant } from "./getTextScriptVariant";

/** Returns the font for a text style, as both a canvas and CSS take it. */
export function getFont(textStyle: TextStyle): string {
  const { fontSize } = getTextScriptVariant(textStyle);
  return `${textStyle.fontStyle} ${textStyle.fontWeight} ${fontSize}px ${textStyle.fontFamily}`;
}
