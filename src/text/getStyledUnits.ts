import { Text } from "../objects/Text";
import { getTextContent } from "./getTextContent";
import { getTextLines } from "./getTextLines";
import { getTextStyleFromText } from "./getTextStyleFromText";

/** Returns each part of a text object that has its own style, including its bullets. */
export function getStyledUnits(text: Text) {
  const textStyle = getTextStyleFromText(text);
  return getTextLines(getTextContent(text))
    .flatMap(({ marker, units }) => (marker === null ? units : [marker, ...units]))
    .map((unit) => ({ ...textStyle, ...unit }));
}
