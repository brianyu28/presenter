import { TextContent } from "../../../types/TextContent";
import { getTextLines } from "./getTextLines";

export function getTextContentLength(text: TextContent): number {
  return getTextLines(text).reduce(
    (totalLength, { units }) => totalLength + getUnitsLength(units),
    0,
  );
}

/** Returns the number of characters in some units of text. */
export function getUnitsLength(units: readonly { readonly text: string }[]): number {
  return units.reduce((length, unit) => length + unit.text.length, 0);
}
