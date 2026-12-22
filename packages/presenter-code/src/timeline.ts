import { Easing, type EasingFunction } from "presenter";

import { type Char, locateSpan, type Row, type TextSpan } from "./document";

/** A change of a number, starting at `time`. */
export interface Segment {
  readonly time: number;
  readonly duration: number;
  readonly from: number;
  readonly to: number;
  readonly easing: EasingFunction;
}

/** The value of a number at `time`, after every segment that's started by then. */
export function valueAt(start: number, segments: readonly Segment[], time: number): number {
  let value = start;
  for (const s of segments) {
    if (s.time > time) {
      break;
    }
    const p = s.duration <= 0 ? 1 : Math.min(1, (time - s.time) / s.duration);
    value = s.from + (s.to - s.from) * s.easing(p);
  }
  return value;
}

const clamp = (p: number) => Math.min(1, Math.max(0, p));

/** Code moving between lines steps aside and fades, travels, then drops in, avoiding other code. */
export const LINE_MOVE = { aside: 0.25, travel: [0.2, 0.8] as const };

/** How far code has stepped aside, from 0 to 1, partway through a move between lines. */
export function asideAt(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  if (p < LINE_MOVE.aside) return Easing.CUBIC(p / LINE_MOVE.aside);
  if (p > 1 - LINE_MOVE.aside) return Easing.CUBIC((1 - p) / LINE_MOVE.aside);
  return 1;
}

/** How far code has traveled, from 0 to 1, partway through a move. */
export function travelAt(p: number, isBetweenLines: boolean): number {
  if (!isBetweenLines) return Easing.CUBIC(clamp(p));
  const [start, end] = LINE_MOVE.travel;
  return Easing.CUBIC(clamp((p - start) / (end - start)));
}

/** A place in the text, in lines from the top and columns from the left. Not always whole. */
export interface Place {
  readonly line: number;
  readonly col: number;
}

/** Text flying to a new place during a move, standing in for its hidden line until it lands. */
export interface Piece {
  readonly chars: readonly Char[];
  /** Where it starts in the text, as it is before the move, or for text fading in, after it. */
  readonly source: Place;
  readonly from: Place;
  readonly to: Place;
  /** Whether it fades out, as deleted text does, or in, as new text does. */
  readonly fade: "none" | "out" | "in";
  /** How many lines a move within a line arcs over or under other text, at its middle. */
  readonly hop: number;
  /** How many columns a move between lines steps aside, and the opacity it fades to (`dip`). */
  readonly aside: number;
  readonly dip: number;
}

/** Where a piece is partway through its move. */
export function pieceAt(piece: Piece, p: number, isBetweenLines: boolean) {
  const { from, to } = piece;
  const travel = travelAt(p, isBetweenLines);
  const aside = isBetweenLines ? asideAt(p) : 0;
  let opacity = 1 - (1 - piece.dip) * aside;
  if (piece.fade === "out") opacity = 1 - Easing.CUBIC(clamp(p / 0.6));
  if (piece.fade === "in") opacity = Easing.CUBIC(clamp((p - 0.4) / 0.6));
  return {
    line: from.line + (to.line - from.line) * travel + piece.hop * Math.sin(Math.PI * travel),
    col: from.col + (to.col - from.col) * travel + piece.aside * aside,
    opacity,
  };
}

/** A line of text and where it's drawn, in lines from the top. */
export interface PlacedRow {
  readonly row: Row;
  readonly line: number;
}

/** Text moving to where it is in the next version, all at once. */
export interface Move {
  readonly start: number;
  readonly end: number;
  readonly from: readonly PlacedRow[];
  readonly to: readonly PlacedRow[];
  /** Characters that moved, rather than making way for others. */
  readonly moved: ReadonlySet<number>;
  readonly isBetweenLines: boolean;
  readonly pieces: readonly Piece[];
  /** Lines that slide whole. The rest are hidden while their pieces fly. */
  readonly sliding: ReadonlySet<number>;
}

/** Text as it is at one moment, which is all that's needed to draw it. */
export interface TextFrame {
  readonly rows: readonly PlacedRow[];
  readonly move: (Move & { readonly progress: number }) | null;
  /**
   * If some text has been deleted, the last moment it was there, and how many
   * milliseconds ago that was, which is infinite if it was before this edit.
   */
  readonly lastWith: (
    span: TextSpan,
  ) => { readonly frame: TextFrame; readonly elapsed: number } | null;
}

const place = (rows: readonly Row[]): PlacedRow[] => rows.map((row, line) => ({ row, line }));

/** Text that isn't changing. */
export function restingText(rows: readonly Row[]): TextFrame {
  const frame: TextFrame = {
    rows: place(rows),
    move: null,
    lastWith: (span) => (locateSpan(rows, span) === null ? { frame, elapsed: Infinity } : null),
  };
  return frame;
}

/** The caret: just before column `col` of a line. */
export interface Caret extends Place {
  readonly opacity: number;
}

/** Where the caret goes: before a column of a line, gliding there from the last mark or jumping. */
interface CaretMark {
  readonly time: number;
  readonly rowId: number;
  readonly col: number;
  /** Milliseconds to glide here from the previous mark, or 0 to jump. */
  readonly glide: number;
}

interface Keyframe {
  readonly time: number;
  readonly rows: readonly Row[];
  /** The move that ends here, if one does. */
  readonly move: Move | null;
}

/** The last item at or before a time, in a list that's in order. */
function lastBefore<T extends { readonly time: number }>(items: readonly T[], time: number) {
  let low = 0;
  let high = items.length;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (items[middle]!.time > time) high = middle;
    else low = middle;
  }
  return low;
}

/**
 * Everything that happens to a block's text and caret over one edit. It's recorded in order, a
 * version of the text at a time, and then says how they look at any moment.
 */
export class Timeline {
  readonly keyframes: Keyframe[] = [];
  private readonly moves: Move[] = [];
  /** Where each line is, and how it slides as lines are added and removed above it. */
  private readonly lines = new Map<number, { start: number; index: number; slides: Segment[] }>();
  private readonly caretMarks: CaretMark[] = [];
  private readonly caretFades: Segment[] = [];
  private readonly deletions = new Map<TextSpan, number | null>();
  private readonly caretStart: number;
  private isCaretVisible: boolean;
  /** Milliseconds as it's played for each one as it was recorded, to fit a set duration. */
  private scale = 1;

  constructor(rows: readonly Row[], caret: { visible: boolean; rowId: number; col: number }) {
    this.isCaretVisible = caret.visible;
    this.caretStart = caret.visible ? 1 : 0;
    this.record(rows, 0, 0);
    if (caret.visible) this.markCaret(0, caret);
  }
  // Recording

  /** Records how the text is from `time` on. Lines that are in new places slide there. */
  record(rows: readonly Row[], time: number, slideDuration: number) {
    rows.forEach((row, index) => {
      const line = this.lineOf(row, index);
      if (index !== line.index) this.slide(row, index, time, slideDuration);
    });
    this.keyframes.push({ time, rows, move: null });
  }

  /** Records a move to `rows`, which end up in place when it ends. */
  recordMove(rows: readonly Row[], move: Omit<Move, "from" | "to">) {
    const from = this.placedAt(move.start);
    const whole: Move = { ...move, from, to: place(rows) };
    // Lines that make way for text moving between lines slide while it travels
    const [start, end] = move.isBetweenLines ? LINE_MOVE.travel : [0, 1];
    const duration = move.end - move.start;
    rows.forEach((row, index) => {
      const line = this.lineOf(row, index);
      if (index === line.index) return;
      if (move.sliding.has(row.id)) {
        this.slide(row, index, move.start + start * duration, (end - start) * duration);
      } else {
        this.slide(row, index, move.end, 0);
      }
    });
    this.moves.push(whole);
    this.keyframes.push({ time: move.end, rows, move: whole });
  }

  private lineOf(row: Row, index: number) {
    let line = this.lines.get(row.id);
    if (line === undefined) {
      line = { start: index, index, slides: [] };
      this.lines.set(row.id, line);
    }
    return line;
  }

  private slide(row: Row, to: number, time: number, duration: number) {
    const line = this.lines.get(row.id)!;
    const from = valueAt(line.start, line.slides, time);
    line.slides.push({ time, from, to, duration, easing: Easing.CUBIC });
    line.index = to;
  }

  /** Whether the caret is showing, as recorded so far. */
  get caretVisible() {
    return this.isCaretVisible;
  }

  /** The line and column that the caret was last sent to, if it's been anywhere. */
  get caretMark(): CaretMark | null {
    return this.caretMarks.at(-1) ?? null;
  }

  markCaret(time: number, { rowId, col }: { rowId: number; col: number }, glide = 0) {
    this.caretMarks.push({ time, rowId, col, glide });
  }

  fadeCaret(visible: boolean, time: number, duration = 150) {
    if (visible === this.isCaretVisible) return;
    const [from, to] = visible ? [0, 1] : [1, 0];
    this.caretFades.push({ time, duration, from, to, easing: Easing.CUBIC });
    this.isCaretVisible = visible;
  }

  /** Whether the caret shows at all, so that it's worth animating. */
  get hasCaret() {
    return this.caretMarks.length > 0;
  }

  /** Ends the recording, stretching or squeezing it to a set duration. Returns how long it is. */
  finish(time: number, duration: number | null): number {
    const slides = [...this.lines.values()].flatMap((line) => line.slides);
    let end = time;
    for (const s of [...slides, ...this.caretFades]) end = Math.max(end, s.time + s.duration);
    if (duration !== null && end > 0) this.scale = duration / end;
    return end * this.scale;
  }

  // Playing, in milliseconds since the start of the edit

  private recordedTime(ms: number) {
    return this.scale > 0 ? ms / this.scale : Infinity;
  }

  textAt(ms: number): TextFrame {
    return this.frameAt(this.recordedTime(ms));
  }

  /** The caret, which follows its line as lines slide, and glides between edits. */
  caretAt(ms: number): Caret {
    const time = this.recordedTime(ms);
    const opacity = valueAt(this.caretStart, this.caretFades, time);
    const index = lastBefore(this.caretMarks, time);
    const placeOf = (mark: CaretMark) => ({ line: this.lineAt(mark.rowId, time), col: mark.col });
    const here = placeOf(this.caretMarks[index]!);
    const next = this.caretMarks[index + 1];
    if (next === undefined || next.glide <= 0 || time <= next.time - next.glide) {
      return { ...here, opacity };
    }
    const there = placeOf(next);
    const p = Easing.CUBIC((time - (next.time - next.glide)) / next.glide);
    return {
      line: here.line + (there.line - here.line) * p,
      col: here.col + (there.col - here.col) * p,
      opacity,
    };
  }

  /** Each version of the text, when it starts, and when any move to it does. */
  versions() {
    return this.keyframes.map(({ time, rows, move }) => ({
      rows,
      start: (move?.start ?? time) * this.scale,
      end: time * this.scale,
    }));
  }

  /**
   * When some text is deleted, or null if it isn't. Text that's never there was
   * deleted before the edit, at negative infinity.
   */
  deletedAt(span: TextSpan): number | null {
    const time = this.recordedDeletion(span);
    return time === null ? null : time * this.scale;
  }

  private lineAt(id: number, time: number) {
    const line = this.lines.get(id);
    return line === undefined ? 0 : valueAt(line.start, line.slides, time);
  }

  private placedAt(time: number): PlacedRow[] {
    const { rows } = this.keyframes[lastBefore(this.keyframes, time)]!;
    return rows.map((row) => ({ row, line: this.lineAt(row.id, time) }));
  }

  private frameAt(time: number): TextFrame {
    const move = this.moves.find((m) => time > m.start && time < m.end);
    return {
      rows: this.placedAt(time),
      move:
        move === undefined
          ? null
          : { ...move, progress: (time - move.start) / (move.end - move.start) },
      lastWith: (span) => {
        const deleted = this.recordedDeletion(span);
        if (deleted === null || time < deleted) return null;
        // Just before the version without it
        return { frame: this.frameAt(deleted - 1e-6), elapsed: (time - deleted) * this.scale };
      },
    };
  }

  private recordedDeletion(span: TextSpan): number | null {
    let deleted = this.deletions.get(span);
    if (deleted === undefined) {
      deleted = null;
      let wasThere = false;
      for (const { time, rows, move } of this.keyframes) {
        const isThere = locateSpan(rows, span) !== null;
        if (wasThere && !isThere) {
          // Text that a move leaves out starts to fade when the move starts
          deleted = move?.start ?? time;
          break;
        }
        wasThere ||= isThere;
      }
      if (!wasThere) deleted = -Infinity;
      this.deletions.set(span, deleted);
    }
    return deleted;
  }
}
