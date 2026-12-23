import { Text } from "../objects/Text";
import { TextUnit } from "../types/TextUnit";
import { getLineX } from "./getLineX";
import { getParagraphOpacity } from "./getParagraphOpacity";
import { TextBlockLine } from "./getTextBlock";
import { TextBox } from "./getTextBox";
import { getUnitsLength } from "./getTextContentLength";

/** As much of a line as is shown, and where it goes. */
export interface DrawnLine {
  readonly line: TextBlockLine;
  readonly opacity: number;
  /** Where the line's text starts, after any marker */
  readonly x: number;
  readonly baselineY: number;
  readonly marker: DrawnUnit | null;
  readonly units: readonly DrawnUnit[];
}

interface DrawnUnit {
  readonly unit: TextUnit;
  readonly x: number;
}

/**
 * Returns the lines of text that are shown. Text is laid out in full even if only part of it is
 * shown, so that it doesn't move as it appears.
 */
export function getDrawnLines(text: Text, { block, textOrigin }: TextBox): DrawnLine[] {
  const drawnLines: DrawnLine[] = [];
  let remainingLength = text.length ?? Infinity;

  for (const line of block.lines) {
    if (remainingLength <= 0) {
      break;
    }

    const opacity = getParagraphOpacity(text.paragraphs, line.paragraph);
    if (opacity !== 0) {
      const x = textOrigin.x + getLineX(text.alignment, block, line);
      drawnLines.push({
        line,
        opacity,
        x,
        baselineY: textOrigin.y + line.baseline,
        marker:
          line.marker === null
            ? null
            : { unit: line.marker, x: x - line.indent + line.markerIndent },
        units: getDrawnUnits(line, x, remainingLength),
      });
    }
    // Paragraphs that aren't shown still count towards `length`
    remainingLength -= getUnitsLength(line.units) + line.trailingSpaces;
  }
  return drawnLines;
}

function getDrawnUnits(line: TextBlockLine, lineX: number, length: number): DrawnUnit[] {
  const drawnUnits: DrawnUnit[] = [];
  let [x, remainingLength] = [lineX, length];
  for (const [index, unit] of line.units.entries()) {
    if (remainingLength <= 0) {
      break;
    }
    drawnUnits.push({ unit: { ...unit, text: sliceText(unit.text, remainingLength) }, x });
    remainingLength -= unit.text.length;
    x += line.measurements[index]?.width ?? 0;
  }
  return drawnUnits;
}

/**
 * Returns the start of some text, up to a length in UTF-16 code units, as `length` counts, without
 * cutting a character like an emoji in half.
 */
function sliceText(text: string, length: number): string {
  let sliced = "";
  for (const character of text) {
    if (sliced.length + character.length > length) {
      break;
    }
    sliced += character;
  }
  return sliced;
}
