import { TextContent } from "../../../types/TextContent";
import { getTextLines } from "./getTextLines";

export function getTextContentLength(text: TextContent): number {
  return getTextLines(text).reduce(
    (totalLength, { units }) =>
      totalLength + units.reduce((lineLength, unit) => lineLength + unit.text.length, 0),
    0,
  );
}
