import { type Color, type TextContent, type TextUnit } from "presenter";

import { type StyledChar } from "./highlight";

/** A character of code, as in `StyledChar`. Never a newline. */
export interface Char {
  readonly char: string;
  readonly color: Color;
  /** Identifies a character through edits and moves, to keep the focus and caret on it. */
  readonly uid: number;
}

/**
 * The characters of some text, one for each UTF-16 code unit, so that each is at its offset in the
 * text. An emoji, which is two code units, is itself and then an empty string.
 */
export const splitChars = (text: string): string[] =>
  [...text].flatMap((char) => (char.length > 1 ? [char, ""] : [char]));

/** A line of code, whose id stays the same as lines are added, removed, and moved around it. */
export interface Row {
  readonly id: number;
  readonly chars: readonly Char[];
}

let nextId = 0;

/** Characters with ids of their own, to add to some code. */
export const newChars = (chars: readonly StyledChar[]): Char[] =>
  chars.map(({ char, color }) => ({ char, color, uid: nextId++ }));

/** A line with an id of its own. */
export const newRow = (chars: readonly Char[] = []): Row => ({ id: nextId++, chars });

/**
 * A character in a flat list of the whole document. A newline's `rowId` is the id of the line it
 * starts, so splitting the list at newlines gives back lines with the same ids.
 */
export interface Item extends Char {
  readonly rowId: number;
}

export const NEWLINE_UID = -1;

export function toItems(rows: readonly Row[], newlineColor: Color): Item[] {
  return rows.flatMap((row, index) => [
    ...(index > 0 ? [{ char: "\n", color: newlineColor, uid: NEWLINE_UID, rowId: row.id }] : []),
    ...row.chars.map((c) => ({ ...c, rowId: -1 })),
  ]);
}

export function toRows(firstRowId: number, items: readonly Item[]): Row[] {
  const rows: { id: number; chars: Char[] }[] = [{ id: firstRowId, chars: [] }];
  for (const { rowId, ...c } of items) {
    if (c.char === "\n") {
      rows.push({ id: rowId, chars: [] });
    } else {
      rows.at(-1)!.chars.push(c);
    }
  }
  return rows;
}

/**
 * Caches a value per list of characters. Rows never change their lists, and typing makes a new list
 * only for the line it changes, so other lines are computed once.
 */
function memo<T>(compute: (chars: readonly Char[]) => T): (chars: readonly Char[]) => T {
  const cache = new WeakMap<readonly Char[], T>();
  return (chars) => {
    let value = cache.get(chars);
    if (value === undefined) {
      value = compute(chars);
      cache.set(chars, value);
    }
    return value;
  };
}

const charsText = memo((chars) => chars.map((c) => c.char).join(""));
export const lineText = (row: Row) => charsText(row.chars);
export const rowsText = (rows: readonly Row[]) => rows.map(lineText).join("\n");
export const indentLength = (text: string) => text.length - text.trimStart().length;

const isSameColor = (a: Color, b: Color) =>
  a === b || (a.red === b.red && a.green === b.green && a.blue === b.blue && a.alpha === b.alpha);

/** Styled text, with a unit for each run of characters that look the same. */
function styleChars(
  chars: readonly Char[],
  opacityAt: number | ((col: number) => number),
): TextContent {
  if (chars.length === 0) {
    return "";
  }
  const units: { text: string; color: Color; opacity: number }[] = [];
  chars.forEach((c, col) => {
    const opacity = typeof opacityAt === "number" ? opacityAt : opacityAt(col);
    const last = units.at(-1);
    if (last !== undefined && last.opacity === opacity && isSameColor(last.color, c.color)) {
      last.text += c.char;
    } else {
      units.push({ text: c.char, color: c.color, opacity });
    }
  });
  return [
    units.map(({ text, color, opacity }): TextUnit => ({
      text,
      color: opacity === 1 ? color : { ...color, alpha: color.alpha * opacity },
    })),
  ];
}

/** The last styled text for each line that's all one opacity, as most are. */
const evenContents = new WeakMap<readonly Char[], { opacity: number; content: TextContent }>();

/** Styled text for a line, whose characters each have an opacity, or all have the same one. */
export function charsToContent(
  chars: readonly Char[],
  opacity: number | ((col: number) => number) = 1,
): TextContent {
  if (typeof opacity !== "number") {
    return styleChars(chars, opacity);
  }
  let cached = evenContents.get(chars);
  if (cached?.opacity !== opacity) {
    cached = { opacity, content: styleChars(chars, opacity) };
    evenContents.set(chars, cached);
  }
  return cached.content;
}

/** The column of each character in a line, by its id. A character there twice is at the last. */
const columnsOf = memo((chars) => new Map(chars.map((c, col) => [c.uid, col])));

export const sameUids = (a: readonly Char[], b: readonly Char[]) =>
  a.length === b.length && a.every((c, i) => c.uid === b[i]!.uid);

/** Some text, by the ids of its characters, so that it can be found after edits and moves. */
export interface TextSpan {
  readonly uids: readonly number[];
  /** Characters with this id or a later one were added after the span was made. */
  readonly addedFrom: number;
}

/** A span of the characters with these ids, which are all there now. */
export const spanOf = (uids: readonly number[]): TextSpan => ({ uids, addedFrom: nextId });

/** Where text is: from its first character to just past its last. */
export interface Location {
  readonly from: { readonly line: number; readonly col: number };
  readonly to: { readonly line: number; readonly col: number };
}

/**
 * Finds the text from a span's first character to its last, with anything that's been added
 * between them, or null if all of it is gone. If an end of it is gone, finds the text from the
 * first character that's left to the last, with any text added since in the deleted end's place.
 * If a move put the ends in the other order, as in swapping two arguments, finds the text around
 * all of the span's characters.
 */
export function locateSpan(rows: readonly Row[], { uids, addedFrom }: TextSpan): Location | null {
  type Place = { line: number; col: number };
  const isBefore = (a: Place, b: Place) => a.line < b.line || (a.line === b.line && a.col < b.col);
  const placeOf = (uid: number): Place | null => {
    for (const [line, row] of rows.entries()) {
      const col = columnsOf(row.chars).get(uid);
      if (col !== undefined) return { line, col };
    }
    return null;
  };
  let first = 0;
  let from: Place | null = null;
  while (first < uids.length && (from = placeOf(uids[first]!)) === null) first++;
  if (from === null) {
    return null;
  }
  let last = uids.length - 1;
  let to = placeOf(uids[last]!);
  while (to === null) to = placeOf(uids[--last]!);
  if (isBefore(to, from)) {
    for (const uid of uids) {
      const place = placeOf(uid);
      if (place !== null && isBefore(place, from)) from = place;
      if (place !== null && isBefore(to, place)) to = place;
    }
  }
  // Text typed where an end was deleted takes its place
  const isAdded = ({ line, col }: Place) => (rows[line]!.chars[col]?.uid ?? -1) >= addedFrom;
  if (first > 0) {
    while (isAdded({ line: from.line, col: from.col - 1 })) from = { ...from, col: from.col - 1 };
  }
  if (last < uids.length - 1) {
    while (isAdded({ line: to.line, col: to.col + 1 })) to = { ...to, col: to.col + 1 };
  }
  return { from, to: { line: to.line, col: to.col + 1 } };
}

/** Text with line endings as "\n" and tabs as spaces. */
export const normalizeWhitespace = (text: string, tabSize: number) =>
  text.replace(/\r\n?/g, "\n").replace(/\t/g, " ".repeat(tabSize));

/**
 * Turns tabs into spaces and drops blank lines at the end. With `dedent`, also drops a template
 * literal's blank first line and shared indentation.
 */
export function normalizeCode(code: string, { dedent = true, tabSize = 4 } = {}): string {
  let lines = normalizeWhitespace(code, tabSize).split("\n");
  if (dedent && lines.length > 1 && lines[0]!.trim() === "") {
    lines.shift();
    const indents = lines.filter((line) => line.trim() !== "").map(indentLength);
    const indent = indents.length > 0 ? Math.min(...indents) : 0;
    lines = lines.map((line) => line.slice(Math.min(indent, indentLength(line))));
  }
  while (lines.length > 1 && lines.at(-1)!.trim() === "") {
    lines.pop();
  }
  return lines.join("\n");
}
