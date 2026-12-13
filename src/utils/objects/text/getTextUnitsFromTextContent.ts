import { TextContent } from "../../../types/TextContent";
import { TextUnit } from "../../../types/TextUnit";

/** Returns the styled pieces of text in each line. Newlines within the text start new lines. */
export function getTextUnitsFromTextContent(text: TextContent): TextUnit[][] {
  const lines = typeof text === "string" ? [[text]] : text;
  return lines.flatMap(splitLineAtNewlines);
}

function splitLineAtNewlines(line: readonly (TextUnit | string)[]): TextUnit[][] {
  const lines: TextUnit[][] = [[]];
  for (const unit of line) {
    const { text, ...style } = typeof unit === "string" ? { text: unit } : unit;
    text.split(/\r?\n/).forEach((lineText, index) => {
      if (index > 0) {
        lines.push([]);
      }
      lines.at(-1)?.push({ ...style, text: lineText });
    });
  }
  return lines;
}
