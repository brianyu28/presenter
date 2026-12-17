import { TextContent } from "../../../types/TextContent";
import { TextParagraph } from "../../../types/TextParagraph";
import { TextUnit } from "../../../types/TextUnit";

/** One line of a text object, before any wrapping. */
export interface TextLine extends Omit<TextParagraph, "marker" | "units"> {
  readonly marker: TextUnit | null;
  /** Index of the paragraph that the line is in, which a text object's `paragraphs` counts. */
  readonly paragraph: number;
  readonly units: readonly TextUnit[];
}

/** Returns the lines of text content. Newlines within the text start new lines. */
export function getTextLines(content: TextContent): TextLine[] {
  return getParagraphs(content).flatMap((paragraph, paragraphIndex) => {
    const { units, marker, ...layout } = Array.isArray(paragraph)
      ? TextParagraph(paragraph)
      : paragraph;

    return splitUnitsAtNewlines(units).map((lineUnits, index) => ({
      ...layout,
      // Only a paragraph's first line has its marker and the space above it
      marker: index === 0 && marker !== null ? getTextUnit(marker) : null,
      paragraph: paragraphIndex,
      spaceBefore: index === 0 ? layout.spaceBefore : 0,
      units: lineUnits,
    }));
  });
}

/** Returns the number of paragraphs in text content, where each line of a string is one. */
export function getTextParagraphCount(content: TextContent): number {
  return getParagraphs(content).length;
}

function getParagraphs(content: TextContent): Exclude<TextContent, string> {
  return typeof content === "string" ? content.split(/\r?\n/).map((line) => [line]) : content;
}

function splitUnitsAtNewlines(units: readonly (TextUnit | string)[]): TextUnit[][] {
  const lines: TextUnit[][] = [[]];
  for (const unit of units) {
    const { text, ...style } = getTextUnit(unit);
    text.split(/\r?\n/).forEach((lineText, index) => {
      if (index > 0) {
        lines.push([]);
      }
      lines.at(-1)?.push({ ...style, text: lineText });
    });
  }
  return lines;
}

function getTextUnit(unit: TextUnit | string): TextUnit {
  return typeof unit === "string" ? { text: unit } : unit;
}
