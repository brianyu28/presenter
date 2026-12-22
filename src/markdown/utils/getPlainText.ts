import { TextContent } from "../../types/TextContent";
import { getTextLines } from "../../utils/objects/text/getTextLines";

/** Returns what text says, without its styles. */
export function getPlainText(content: TextContent): string {
  return getTextLines(content)
    .map(({ units }) => units.map(({ text }) => text).join(""))
    .join("\n");
}
