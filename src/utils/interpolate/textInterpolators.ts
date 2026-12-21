import { Interpolator } from "../../types/Interpolator";
import { TextContent } from "../../types/TextContent";
import { retypeTextContent } from "../objects/text/textContentChanges";

const isTextContent = (value: unknown, propertyName: string): value is TextContent =>
  propertyName === "text" && (typeof value === "string" || Array.isArray(value));

/**
 * Changes text by erasing it back to where the old and new text start to differ, then typing the
 * rest of the new text. Pass it in an animation's `interpolators`, or use `Text.retype`. Works on
 * text objects, including ones that show a `value`, and on computed objects' `text`.
 */
export const retypeText: Interpolator<TextContent> = {
  check: isTextContent,
  interpolate: (from, to, proportion) => retypeTextContent(from, to, proportion),
};

/**
 * Changes text as soon as an animation starts, instead of fading from the old text to the new. Pass
 * it in an animation's `interpolators` to change a text object's text along with other properties.
 */
export const switchText: Interpolator<TextContent> = {
  check: isTextContent,
  interpolate: (from, to, proportion) => (proportion > 0 ? to : from),
};
