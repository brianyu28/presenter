import { type Color } from "presenter";

import { type Hunk } from "./diff";
import { type Char, newChars, newRow, type Row, splitChars } from "./document";

export interface TypingOptions {
  /** Milliseconds to type each character. */
  readonly msPerChar: number;
  /** Milliseconds to delete each character. */
  readonly msPerDelete: number;
  /** Whether indentation at the start of a typed line appears at once, as in an editor. */
  readonly instantIndent: boolean;
  /** Milliseconds for lines to slide when a line is added or removed above them. */
  readonly shiftDuration: number;
}

/** Events reported while simulating typing. */
export type TypingEvent =
  | { kind: "hunk"; rows: Row[]; caret: { line: number; col: number } }
  | { kind: "key"; rows: Row[]; caret: { line: number; col: number }; ms: number }
  | { kind: "done"; rows: Row[] };

/**
 * Plays hunks a keystroke at a time, reporting each to `onEvent`. New lines are typed with Enter
 * at the end of the line above, or by opening a line above if they come first.
 */
export function simulateTyping(
  start: readonly Row[],
  hunks: readonly Hunk[],
  newColors: readonly Color[],
  plainColor: Color,
  o: TypingOptions,
  onEvent: (event: TypingEvent) => void = () => {},
): Row[] {
  type Typed = Char & { readonly finalColor: Color };
  // Lines change in place and cache their last row until changed, so a keystroke costs one line.
  type Line = { readonly id: number; chars: Typed[]; row: Row | null };
  const lines: Line[] = start.map((row) => ({ id: row.id, chars: [], row: null }));
  // Kept characters take their new color. Offsets count newlines between lines, as hunks do.
  let delta = 0;
  let hunkIndex = 0;
  let offset = 0;
  start.forEach((row, r) => {
    if (r > 0) offset++;
    for (const c of row.chars) {
      while (
        hunkIndex < hunks.length &&
        hunks[hunkIndex]!.start + hunks[hunkIndex]!.deleteCount <= offset
      ) {
        delta += hunks[hunkIndex]!.insert.length - hunks[hunkIndex]!.deleteCount;
        hunkIndex++;
      }
      const isDeleted = hunks[hunkIndex] !== undefined && offset >= hunks[hunkIndex]!.start;
      const finalColor = isDeleted ? c.color : (newColors[offset + delta] ?? c.color);
      lines[r]!.chars.push({ ...c, finalColor });
      offset++;
    }
  });

  const current = (): Row[] =>
    lines.map((line) => (line.row ??= { id: line.id, chars: line.chars.slice() }));
  /** The line and column of an offset; a line's end is where its newline is. */
  const positionOf = (index: number) => {
    let rest = index;
    for (let line = 0; line < lines.length; line++) {
      const length = lines[line]!.chars.length;
      if (rest <= length) return { line, col: rest };
      rest -= length + 1;
    }
    return { line: lines.length - 1, col: lines.at(-1)!.chars.length };
  };
  const changed = (line: Line) => {
    line.row = null;
    return line;
  };
  const insertAt = (index: number, char: string, colorOffset: number) => {
    const { line, col } = positionOf(index);
    const color = newColors[colorOffset] ?? plainColor;
    const here = changed(lines[line]!);
    if (char === "\n") {
      // The rest of the line goes onto a new line after it
      lines.splice(line + 1, 0, { id: newRow().id, chars: here.chars.splice(col), row: null });
    } else {
      const [typed] = newChars([{ char, color }]);
      here.chars.splice(col, 0, { ...typed!, finalColor: color });
    }
  };
  const deleteAt = (index: number) => {
    const { line, col } = positionOf(index);
    const here = changed(lines[line]!);
    if (col < here.chars.length) {
      here.chars.splice(col, 1);
    } else {
      // Deleting a newline joins the next line onto this one
      here.chars.push(...lines.splice(line + 1, 1)[0]!.chars);
    }
  };
  const key = (ms: number, caret: number) =>
    onEvent({ kind: "key", rows: current(), caret: positionOf(caret), ms });
  /**
   * Types text. With `instantIndent`, leading indentation appears at once. After a new line pushes
   * lines down, typing waits for them to slide out of the way.
   */
  const type = (text: string, at: number, offset: number, atLineStart: boolean, wait = 0) => {
    splitChars(text).forEach((char, k) => {
      const isNewline = char === "\n";
      insertAt(at + k, char, offset + k);
      const isIndent = atLineStart && o.instantIndent && (char === " " || char === "\t");
      atLineStart = isNewline || isIndent;
      const isInstant = isIndent || char === "";
      key(isInstant ? 0 : Math.max(o.msPerChar, wait), at + k + 1);
      if (!isInstant) wait = 0;
      if (isNewline && positionOf(at + k + 1).line < lines.length - 1) wait = o.shiftDuration;
    });
  };

  let shift = 0;
  hunks.forEach((hunk, h) => {
    const start = hunk.start + shift;
    onEvent({ kind: "hunk", rows: current(), caret: positionOf(start + hunk.deleteCount) });
    for (let k = hunk.deleteCount - 1; k >= 0; k--) {
      deleteAt(start + k);
      key(o.msPerDelete, start + k);
    }
    const lastNewline = hunk.insert.lastIndexOf("\n");
    const at = positionOf(start);
    const isAtLineStart = at.col === 0;
    const wouldPushText = at.col < lines[at.line]!.chars.length;
    if (lastNewline >= 0 && isAtLineStart && wouldPushText) {
      // Open a line above rather than pushing this one down, so this line keeps its id and slides.
      lines.splice(at.line, 0, { id: newRow().id, chars: [], row: null });
      key(o.msPerChar, start);
      type(hunk.insert.slice(0, lastNewline), start, hunk.newStart, true, o.shiftDuration);
      // Then what goes in front of this line's own text
      const rest = lastNewline + 1;
      type(hunk.insert.slice(rest), start + rest, hunk.newStart + rest, true);
    } else {
      type(hunk.insert, start, hunk.newStart, false);
    }
    shift += hunk.insert.length - hunk.deleteCount;
    // Text up to the next edit takes its new colors, as an editor rehighlights
    const next = hunks[h + 1];
    const end = next === undefined ? Infinity : next.start + shift;
    let lineStart = 0;
    for (const line of lines) {
      if (lineStart >= end) break;
      const count = Math.min(line.chars.length, end - lineStart);
      for (let i = 0; i < count; i++) {
        const c = line.chars[i]!;
        if (c.color !== c.finalColor) {
          changed(line).chars[i] = { ...c, color: c.finalColor };
        }
      }
      lineStart += line.chars.length + 1;
    }
    onEvent({ kind: "done", rows: current() });
  });
  return lines.map((line) => ({
    id: line.id,
    chars: line.chars.map(({ char, color, uid }) => ({ char, color, uid })),
  }));
}
