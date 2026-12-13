import { TextUnit } from "../../../../types/TextUnit";
import {
  getIndexBeforeSpaces,
  getLineBreakIndices,
} from "../../../../utils/objects/text/getLineBreakIndices";

/** Allows for rounding when adding up the widths of text. */
const WIDTH_TOLERANCE = 0.01;

export interface WrappedLine {
  readonly units: readonly TextUnit[];
  /** Number of spaces left out at the end of the line, which still count towards `length`. */
  readonly trailingSpaces: number;
}

/**
 * Splits a line of text into lines that each fit within a width.
 *
 * @param measure Returns the width of a line of text units.
 */
export function wrapTextUnits(
  units: readonly TextUnit[],
  width: number,
  measure: (units: readonly TextUnit[]) => number,
): WrappedLine[] {
  const text = units.map((unit) => unit.text).join("");
  if (text === "") {
    return [{ trailingSpaces: 0, units }];
  }

  const getUnits = (start: number, end: number) =>
    sliceTextUnits(units, start, getIndexBeforeSpaces(text, start, end));
  const isFitting = (start: number, end: number) =>
    measure(getUnits(start, end)) <= width + WIDTH_TOLERANCE;

  const breakIndices = [...getLineBreakIndices(text), text.length];
  const lines: WrappedLine[] = [];
  let start = 0;
  let nextBreak = 0;

  while (start < text.length) {
    let end = start;
    let breakIndex = breakIndices[nextBreak];
    while (breakIndex !== undefined && isFitting(start, breakIndex)) {
      end = breakIndex;
      nextBreak++;
      breakIndex = breakIndices[nextBreak];
    }

    // Split a word that doesn't fit on a line by itself
    if (end === start) {
      end = getWordEnd(text, start, breakIndex ?? text.length, isFitting);
      if (end === breakIndex) {
        nextBreak++;
      }
    }

    lines.push({
      trailingSpaces: end - getIndexBeforeSpaces(text, start, end),
      units: getUnits(start, end),
    });
    start = end;
  }

  return lines;
}

/** Returns where to split a word so that it fits, keeping at least one character. */
function getWordEnd(
  text: string,
  start: number,
  end: number,
  isFitting: (start: number, end: number) => boolean,
): number {
  let wordEnd = start;
  // Emoji and accented letters can be made of several characters that can't be separated
  for (const { index, segment } of new Intl.Segmenter().segment(text.slice(start, end))) {
    const characterEnd = start + index + segment.length;
    if (wordEnd > start && !isFitting(start, characterEnd)) {
      break;
    }
    wordEnd = characterEnd;
  }
  return wordEnd;
}

/** Returns the part of the text units between two indices of their combined text. */
function sliceTextUnits(units: readonly TextUnit[], start: number, end: number): TextUnit[] {
  const slicedUnits: TextUnit[] = [];
  let unitStart = 0;
  for (const unit of units) {
    const text = unit.text.slice(Math.max(0, start - unitStart), Math.max(0, end - unitStart));
    if (text !== "") {
      slicedUnits.push({ ...unit, text });
    }
    unitStart += unit.text.length;
  }

  // A line with only spaces still needs a style, which determines its height
  const [firstUnit] = units;
  return slicedUnits.length === 0 && firstUnit !== undefined
    ? [{ ...firstUnit, text: "" }]
    : slicedUnits;
}
