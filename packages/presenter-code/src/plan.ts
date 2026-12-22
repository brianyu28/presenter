import { type Color } from "presenter";

import { type Hunk } from "./diff";
import { type Char, newChars, newRow, type Row, sameUids } from "./document";
import { type StyledChar } from "./highlight";
import { type Piece, type Place, Timeline } from "./timeline";
import { simulateTyping, type TypingOptions } from "./typing";

/** How many lines code hops over or under other code when it moves within a line. */
const MOVE_HOP_LINES = 0.75;
/** How many columns code steps aside when it moves between lines. */
export const MOVE_ASIDE_COLS = 3;

/** When the caret shows: never, only while typing, or always once shown (resting after edits). */
export type CaretMode = "never" | "typing" | "always";

export interface EditOptions extends TypingOptions {
  /** "type" edits code a keystroke at a time. "morph" moves, fades out, and fades in all at once. */
  readonly transition: "type" | "morph";
  /** Milliseconds between separate edits, while the caret moves to the next one. */
  readonly pauseBetweenEdits: number;
  /** Whether moved code flies to its new place instead of being retyped. Reindented lines slide. */
  readonly moves: boolean;
  /** Milliseconds for code to move, and for a whole morph. */
  readonly moveDuration: number;
  /** When the typing caret shows during this edit. */
  readonly caret: CaretMode;
  /** If set, the whole edit is stretched or squeezed to take this many milliseconds. */
  readonly duration: number | null;
  /** Unfocus as the edit starts, as `unfocus()` does. */
  readonly unfocus: boolean;
}

const isVisible = (chars: readonly Char[]) => chars.some((c) => c.char.trim() !== "");

/** Plans an edit a stage at a time, recording how the text and caret look on a timeline. */
export class EditPlan {
  readonly timeline: Timeline;
  private current: readonly Row[];
  private time = 0;
  private readonly options: EditOptions;
  private readonly plainColor: Color;

  constructor(
    rows: readonly Row[],
    caret: { visible: boolean; rowId: number; col: number },
    options: EditOptions,
    plainColor: Color,
  ) {
    this.timeline = new Timeline(rows, caret);
    this.current = rows;
    this.options = options;
    this.plainColor = plainColor;
  }

  /** The text as of the stages so far. */
  get rows(): readonly Row[] {
    return this.current;
  }

  /** Finishes the plan, and returns how many milliseconds it takes. */
  finish(): number {
    return this.timeline.finish(this.time, this.options.duration);
  }

  wait(ms: number) {
    this.time += Math.max(0, ms);
  }

  private record(rows: readonly Row[]) {
    this.timeline.record(rows, this.time, this.options.shiftDuration);
    this.current = rows;
  }

  /** Moves text to where it is in `next`, fading what's only in one of them if `fades`. */
  transition(next: readonly Row[], moved: ReadonlySet<number>, duration: number, fades: boolean) {
    const { timeline, current } = this;
    const start = this.time;
    const end = start + duration;
    const wasCaretVisible = timeline.caretVisible;
    timeline.fadeCaret(false, start);

    const placesIn = (rows: readonly Row[]) =>
      new Map(rows.flatMap((row, line) => row.chars.map((c, col) => [c.uid, { line, col }])));
    const oldPlaces = placesIn(current);
    const newPlaces = placesIn(next);
    const isBetweenLines = [...moved].some(
      (uid) => oldPlaces.get(uid)?.line !== newPlaces.get(uid)?.line,
    );

    // Unchanged lines slide. Others hide while their pieces fly, then show their new text.
    const oldRows = new Map(current.map((row) => [row.id, row]));
    const sliding = new Set(
      next.flatMap((row) => {
        const old = oldRows.get(row.id);
        return old !== undefined && sameUids(old.chars, row.chars) ? [row.id] : [];
      }),
    );
    const pieces: Piece[] = [];
    const still = { fade: "none", hop: 0, aside: 0, dip: 1 } as const;
    timeline.textAt(start).rows.forEach(({ row, line: y }, line) => {
      if (sliding.has(row.id)) return;
      for (const { col, chars } of this.runs(row, newPlaces, moved)) {
        const from = { line: y, col };
        const source = { line, col };
        const to = newPlaces.get(chars[0]!.uid);
        if (to === undefined) {
          if (fades) pieces.push({ ...still, chars, source, from, to: from, fade: "out" });
          continue;
        }
        // Moved text hops over or under within a line, or steps aside between lines
        const isMoved = moved.has(chars[0]!.uid);
        const isSameLine = Math.abs(from.line - to.line) < 0.01;
        const isAside = isMoved && isBetweenLines;
        pieces.push({
          chars,
          source,
          from,
          to,
          fade: "none",
          hop: isMoved && isSameLine ? (to.col >= from.col ? -1 : 1) * MOVE_HOP_LINES : 0,
          aside: isAside ? MOVE_ASIDE_COLS : 0,
          dip: isAside ? 0.4 : 1,
        });
      }
    });
    if (fades) {
      next.forEach((row, line) => {
        if (sliding.has(row.id)) return;
        for (const { col, chars } of this.runs(row, oldPlaces, moved)) {
          if (oldPlaces.has(chars[0]!.uid)) continue;
          const at = { line, col };
          pieces.push({ ...still, chars, source: at, from: at, to: at, fade: "in" });
        }
      });
    }

    timeline.recordMove(next, { start, end, moved, isBetweenLines, pieces, sliding });
    this.current = next;
    this.time = end;
    if (wasCaretVisible && this.options.caret !== "never") {
      // The caret returns at the end of its line, or of the text if its line is gone
      const row = next.find((r) => r.id === timeline.caretMark?.rowId) ?? next.at(-1)!;
      timeline.markCaret(end, { rowId: row.id, col: row.chars.length });
      timeline.fadeCaret(true, end);
    }
  }

  /** A line's visible text, in runs of characters that stay together in the other version. */
  private *runs(row: Row, others: ReadonlyMap<number, Place>, moved: ReadonlySet<number>) {
    for (let col = 0; col < row.chars.length;) {
      const first = row.chars[col]!.uid;
      const place = others.get(first);
      let end = col + 1;
      for (; end < row.chars.length; end++) {
        const { uid } = row.chars[end]!;
        const other = others.get(uid);
        const isTogether =
          place === undefined
            ? other === undefined
            : other?.line === place.line &&
              other.col === place.col + (end - col) &&
              moved.has(uid) === moved.has(first);
        if (!isTogether) break;
      }
      const chars = row.chars.slice(col, end);
      if (isVisible(chars)) yield { col, chars };
      col = end;
    }
  }

  /** Types and deletes, one hunk at a time. `newColors` are the colors of the result. */
  type(hunks: readonly Hunk[], newColors: readonly Color[]) {
    if (hunks.length === 0) return;
    const { timeline, options: o } = this;
    let isFirst = true;
    const mark = (rows: readonly Row[], { line, col }: Place, glide = 0) => {
      if (o.caret !== "never") timeline.markCaret(this.time, { rowId: rows[line]!.id, col }, glide);
    };
    const start = this.current;
    this.current = simulateTyping(start, hunks, newColors, this.plainColor, o, (event) => {
      if (event.kind === "key") {
        this.time += event.ms;
        this.record(event.rows);
        mark(event.rows, event.caret);
        return;
      }
      if (event.kind === "done") {
        this.record(event.rows);
        return;
      }
      // Go to where the next edit starts
      const last = timeline.caretMark;
      const isThere =
        last?.rowId === event.rows[event.caret.line]!.id && last.col === event.caret.col;
      if (!isFirst) {
        if (isThere) return;
        this.time += o.pauseBetweenEdits;
        mark(event.rows, event.caret, o.pauseBetweenEdits);
        return;
      }
      isFirst = false;
      if (o.caret === "never") {
        timeline.fadeCaret(false, this.time);
      } else if (!timeline.caretVisible) {
        mark(event.rows, event.caret);
        timeline.fadeCaret(true, this.time, 100);
        this.time += 150;
      } else if (!isThere) {
        this.time += 250;
        mark(event.rows, event.caret, 250);
      }
    });
    if (o.caret === "typing") {
      this.time += 400;
      timeline.fadeCaret(false, this.time);
      this.time += 150;
    }
  }

  /** Appends lines like output, at once or one at a time. The first continues the last line. */
  print(lines: readonly (readonly StyledChar[])[], msPerLine: number) {
    const next = [...this.current];
    lines.forEach((line, i) => {
      const chars = newChars(line);
      if (i === 0) {
        const last = next.at(-1)!;
        next[next.length - 1] = { id: last.id, chars: [...last.chars, ...chars] };
      } else {
        this.time += msPerLine;
        next.push(newRow(chars));
      }
      if (msPerLine > 0 || i === lines.length - 1) {
        this.record([...next]);
        // Output leaves the caret at its end
        const last = next.at(-1)!;
        if (this.timeline.caretVisible) {
          this.timeline.markCaret(this.time, { rowId: last.id, col: last.chars.length });
        }
      }
    });
  }
}
