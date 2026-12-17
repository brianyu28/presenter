import type { TextContent, TextParagraph, TextUnit } from "presenter";

import { areEqual } from "../values";

export type TextStyle = Required<Omit<TextUnit, "text">>;

/** Styles that part of some text has, in place of the ones that its text object has. */
export type StyleChanges = Partial<TextStyle>;

/** Some text that all has the same style. */
interface StyledRun {
  readonly text: string;
  readonly style: StyleChanges;
}

/** A line of text, which might also be a paragraph with options like a bullet. */
export interface StyledLine {
  readonly runs: readonly StyledRun[];
  readonly paragraph: Omit<TextParagraph, "units"> | null;
}

/**
 * Text where parts of it can have their own styles, in a form that's easier to edit than the
 * `text` of a text object. Places in it are counted in characters, with one for each line break.
 */
export type StyledText = readonly StyledLine[];

export interface TextRange {
  readonly start: number;
  readonly end: number;
}

const EMPTY_TEXT: StyledText = [{ runs: [], paragraph: null }];

/** Reads the content of a text object, or returns null if it isn't text. */
export function getStyledText(content: unknown): StyledText | null {
  if (typeof content === "string") {
    return createLines(content, {});
  }
  if (!Array.isArray(content)) {
    return null;
  }
  const lines: StyledLine[] = [];
  for (const line of content as Exclude<TextContent, string>) {
    const { units, ...paragraph } = Array.isArray(line) ? { units: line } : line;
    if (!Array.isArray(units) || !units.every(isTextUnit)) {
      return null;
    }
    const parts = units.map((unit) => {
      const { text, ...style } = typeof unit === "string" ? { text: unit } : unit;
      return createLines(text, style);
    });
    const unitLines = joinTexts([EMPTY_TEXT, ...parts]);
    if (Array.isArray(line)) {
      lines.push(...unitLines);
    } else {
      // Only a paragraph's first line has its bullet and the space above it
      const firstLine = paragraph as StyledLine["paragraph"];
      const otherLine = { ...firstLine!, marker: null, spaceBefore: 0 };
      lines.push(
        ...unitLines.map(({ runs }, index) => ({
          runs,
          paragraph: index === 0 ? firstLine : otherLine,
        })),
      );
    }
  }
  return lines.length === 0 ? EMPTY_TEXT : lines;
}

/**
 * Returns what each paragraph of a text object's content says, without its styles. A text object's
 * `paragraphs` counts these, where each line of a string is one.
 */
export function getParagraphTexts(content: unknown): string[] {
  if (typeof content === "string") {
    return content.split(/\r?\n/);
  }
  if (!Array.isArray(content)) {
    return [];
  }
  return content.map((row: unknown) => {
    const units: unknown = Array.isArray(row) ? row : (row as { units?: unknown } | null)?.units;
    return Array.isArray(units)
      ? units.map((unit: unknown) => (isTextUnit(unit) ? getUnitText(unit) : "")).join("")
      : "";
  });
}

function getUnitText(unit: TextUnit | string): string {
  return typeof unit === "string" ? unit : unit.text;
}

function isTextUnit(unit: unknown): unit is TextUnit | string {
  return typeof unit === "string" || typeof (unit as TextUnit | null)?.text === "string";
}

/** Returns the content for a text object, which stays a string if it was one and still can be. */
export function getTextContent(text: StyledText, previousContent: unknown): TextContent {
  if (typeof previousContent === "string" && isPlain(text)) {
    return getString(text);
  }
  return text.map(({ paragraph, runs }) => {
    const units = runs.map((run) => (hasStyle(run) ? { ...run.style, text: run.text } : run.text));
    return paragraph === null ? units : { ...paragraph, units };
  });
}

/** Whether text is all in the style of its text object. */
export function isPlain(text: StyledText): boolean {
  return text.every(({ paragraph, runs }) => paragraph === null && !runs.some(hasStyle));
}

/** Returns text without its styles, with a line break between lines. */
export function getString(text: StyledText): string {
  return text.map(({ runs }) => runs.map((run) => run.text).join("")).join("\n");
}

export function getLength(text: StyledText): number {
  return getString(text).length;
}

// Changes

/** Replaces part of some text, where what's inserted can have line breaks in it. */
export function replaceRange(
  text: StyledText,
  { end, start }: TextRange,
  inserted: string,
  style: StyleChanges = getStyleAt(text, start),
): StyledText {
  const before = getPart(text, 0, start);
  // New lines are the same kind of paragraph as the one that they're added to
  const { paragraph } = before.at(-1)!;
  const lines = createLines(inserted, style).map((line) => ({ ...line, paragraph }));
  return joinTexts([before, lines, getPart(text, end, Infinity)]);
}

/** What text becomes when all of it is deleted, so that there's still something to click on */
export const PLACEHOLDER_TEXT = "Text";

/** Returns text, or the placeholder instead if it's all blank, in the style of the text's start. */
export function withPlaceholder(text: StyledText): StyledText {
  if (getString(text).trim() !== "") {
    return text;
  }
  return replaceRange(text, { start: 0, end: getLength(text) }, PLACEHOLDER_TEXT);
}

/** Changes text to be a different string, and keeps the styles of everything that's the same. */
export function replaceString(text: StyledText, newString: string): StyledText {
  const oldString = getString(text);
  const maxLength = Math.min(oldString.length, newString.length);
  let start = 0;
  while (start < maxLength && oldString[start] === newString[start]) {
    start++;
  }
  let endLength = 0;
  while (
    endLength < maxLength - start &&
    oldString.at(-1 - endLength) === newString.at(-1 - endLength)
  ) {
    endLength++;
  }
  const range = { start, end: oldString.length - endLength };
  return replaceRange(text, range, newString.slice(start, newString.length - endLength));
}

/** Gives part of some text different styles, where undefined ones go back to the text object's. */
export function applyStyle(
  text: StyledText,
  { end, start }: TextRange,
  changes: StyleChanges,
): StyledText {
  const styled = getPart(text, start, end).map(({ paragraph, runs }) => ({
    paragraph,
    runs: runs.map((run) => ({ text: run.text, style: changeStyle(run.style, changes) })),
  }));
  return joinTexts([getPart(text, 0, start), styled, getPart(text, end, Infinity)]);
}

export function changeStyle(style: StyleChanges, changes: StyleChanges): StyleChanges {
  return Object.fromEntries(
    Object.entries({ ...style, ...changes }).filter(([, value]) => value !== undefined),
  );
}

/**
 * Finds styles that all of some text has now, but didn't before, which are better to give to the
 * whole text object. Returns those, and the text without them.
 */
export function takeSharedStyles(
  text: StyledText,
  previousText: StyledText,
): { text: StyledText; styles: StyleChanges } {
  const previousStyles = getSharedStyles(previousText);
  const styles = Object.fromEntries(
    Object.entries(getSharedStyles(text)).filter(
      ([key, value]) => !areEqual(value, previousStyles[key as keyof TextStyle]),
    ),
  );
  const removed = Object.fromEntries(Object.keys(styles).map((key) => [key, undefined]));
  return { text: applyStyle(text, { start: 0, end: getLength(text) }, removed), styles };
}

// Paragraphs

export type Paragraph = Omit<TextParagraph, "units">;

/** The marker for new bullets, at every level */
const BULLET = "•";

/** Returns the indices of the first and last lines that part of some text is on. */
export function getLineRange(text: StyledText, { end, start }: TextRange): [number, number] {
  let first: number | null = null;
  let position = 0;
  for (const [index, { runs }] of text.entries()) {
    const lineEnd = position + runs.reduce((total, run) => total + run.text.length, 0);
    first ??= start <= lineEnd ? index : null;
    if (end <= lineEnd) {
      return [first ?? index, index];
    }
    position = lineEnd + 1;
  }
  const last = text.length - 1;
  return [first ?? last, last];
}

/** Returns the paragraphs of the lines that part of some text is on. */
export function getParagraphs(text: StyledText, range: TextRange): (Paragraph | null)[] {
  const [first, last] = getLineRange(text, range);
  return text.slice(first, last + 1).map(({ paragraph }) => paragraph);
}

/** Changes the paragraphs of the lines that part of some text is on. */
export function changeParagraphs(
  text: StyledText,
  range: TextRange,
  change: (paragraph: Paragraph | null) => Paragraph | null,
): StyledText {
  const [first, last] = getLineRange(text, range);
  return text.map((line, index) =>
    index < first || index > last ? line : { ...line, paragraph: change(line.paragraph) },
  );
}

/** Whether a paragraph has a bullet or a number. */
export function hasMarker(paragraph: Paragraph | null): boolean {
  const { marker = null } = paragraph ?? {};
  return marker !== null && (typeof marker === "string" ? marker : marker.text) !== "";
}

/**
 * Returns a bulleted paragraph like the nearest one to some lines, so that new bullets match the
 * others. Without any, its spacing is like Markdown's, in proportion to the font size.
 */
export function getBulletParagraph(
  text: StyledText,
  range: TextRange,
  fontSize: number,
): Paragraph {
  const [first, last] = getLineRange(text, range);
  const above = text.slice(0, first).reverse();
  const below = text.slice(last + 1);
  const nearest = [...above, ...below].find(({ paragraph }) => hasMarker(paragraph))?.paragraph;
  if (nearest) {
    return nearest;
  }
  return {
    indent: Math.round(fontSize * 1.25),
    marker: BULLET,
    markerIndent: 0,
    spaceBefore: Math.round(fontSize * 0.25),
  };
}

/**
 * Moves a bulleted paragraph in or out by a level, or returns null if it can't move out any further.
 */
export function nestParagraph(paragraph: Paragraph, levels: number): Paragraph | null {
  const step = getStep(paragraph);
  const level = getLevel(paragraph) + levels;
  return step <= 0 || level < 0 ? null : setLevel(paragraph, step, level);
}

/** Gives some lines bullets, or takes them away if they all have them already. */
export function toggleBullets(text: StyledText, range: TextRange, fontSize: number): StyledText {
  if (getParagraphs(text, range).every(hasMarker)) {
    return changeParagraphs(text, range, () => null);
  }
  const bullet = getBulletParagraph(text, range, fontSize);
  return changeParagraphs(text, range, (paragraph) => (hasMarker(paragraph) ? paragraph : bullet));
}

/** Returns how deeply a bulleted paragraph is nested, where 0 is the outermost level. */
export function getLevel(paragraph: Paragraph): number {
  const step = getStep(paragraph);
  return step > 0 ? Math.round(paragraph.markerIndent / step) : 0;
}

/** Returns the space for a paragraph's bullet, which is also how far each level is indented. */
export function getStep({ indent, markerIndent }: Paragraph): number {
  return indent - markerIndent;
}

function setLevel(paragraph: Paragraph, step: number, level: number): Paragraph {
  return { ...paragraph, indent: step * (level + 1), markerIndent: step * level };
}

/** Changes the details of the bulleted paragraphs among some lines. Other lines stay the same. */
export function changeBullets(
  text: StyledText,
  range: TextRange,
  { indent, level, marker }: { indent?: number; level?: number; marker?: string },
): StyledText {
  return changeParagraphs(text, range, (paragraph) => {
    if (paragraph === null || !hasMarker(paragraph)) {
      return paragraph;
    }
    const { marker: oldMarker } = paragraph;
    return {
      ...setLevel(paragraph, indent ?? getStep(paragraph), level ?? getLevel(paragraph)),
      ...(marker !== undefined && {
        // A marker with a style of its own keeps it
        marker:
          typeof oldMarker === "object" && oldMarker !== null
            ? { ...oldMarker, text: marker }
            : marker,
      }),
    };
  });
}

/** Changes the space above some lines, which makes them paragraphs if they aren't yet. */
export function setSpaceBefore(
  text: StyledText,
  range: TextRange,
  spaceBefore: number,
): StyledText {
  return changeParagraphs(text, range, (paragraph) => ({
    ...(paragraph ?? { indent: 0, marker: null, markerIndent: 0 }),
    spaceBefore,
  }));
}

// Styles

/** Returns the style that's typed with at a place, which is that of the character before it. */
export function getStyleAt(text: StyledText, position: number): StyleChanges {
  const before = getPart(text, 0, position);
  const [lineAfter] = getPart(text, position, Infinity);
  const run =
    before.at(-1)?.runs.at(-1) ??
    lineAfter?.runs[0] ??
    // A new line starts out like the end of the one before it
    before.flatMap(({ runs }) => runs).at(-1);
  return run?.style ?? {};
}

/** Returns the styles that are the same throughout some text, given those of its text object. */
export function getSharedStyles(text: StyledText, baseStyle: StyleChanges = {}): StyleChanges {
  const [first = baseStyle, ...others] = text.flatMap(({ runs }) =>
    runs.map(({ style }): StyleChanges => ({ ...baseStyle, ...style })),
  );
  return Object.fromEntries(
    Object.entries(first).filter(([key, value]) =>
      others.every((style) => areEqual(style[key as keyof TextStyle], value)),
    ),
  );
}

function hasStyle({ style }: StyledRun): boolean {
  return Object.keys(style).length > 0;
}

// Parts

function createLines(text: string, style: StyleChanges): StyledText {
  return text.split(/\r?\n/).map((line) => ({
    runs: line === "" ? [] : [{ text: line, style: changeStyle(style, {}) }],
    paragraph: null,
  }));
}

export function getPart(text: StyledText, start: number, end: number): StyledText {
  const lines: StyledLine[] = [];
  let position = 0;
  for (const { paragraph, runs } of text) {
    const lineStart = position;
    const lineRuns: StyledRun[] = [];
    for (const { style, text: runText } of runs) {
      const part = runText.slice(Math.max(0, start - position), Math.max(0, end - position));
      if (part !== "") {
        lineRuns.push({ text: part, style });
      }
      position += runText.length;
    }
    if (position >= start && lineStart <= end) {
      lines.push({ runs: lineRuns, paragraph });
    }
    position++;
  }
  return lines.length === 0 ? EMPTY_TEXT : lines;
}

/** Joins texts together, where the first line of each one continues the line before it. */
export function joinTexts(texts: readonly StyledText[]): StyledText {
  const lines: StyledLine[] = [];
  for (const text of texts) {
    text.forEach((line, index) => {
      const lastLine = lines.at(-1);
      if (index > 0 || lastLine === undefined) {
        lines.push(line);
      } else {
        lines[lines.length - 1] = { ...lastLine, runs: joinRuns([...lastLine.runs, ...line.runs]) };
      }
    });
  }
  return lines;
}

function joinRuns(runs: StyledRun[]): StyledRun[] {
  const joined: StyledRun[] = [];
  for (const run of runs) {
    const last = joined.at(-1);
    if (last !== undefined && areEqual(last.style, run.style)) {
      joined[joined.length - 1] = { ...last, text: last.text + run.text };
    } else {
      joined.push(run);
    }
  }
  return joined;
}
