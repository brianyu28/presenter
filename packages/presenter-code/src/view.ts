import { Animate, type Color, Easing, type UnitSlideAnimation, Update } from "presenter";

import { type Block, type BlockProps, type BlockSettings, type CodeBlock } from "./block";
import {
  indentLength,
  lineText,
  locateSpan,
  newChars,
  newRow,
  type Row,
  rowsText,
  spanOf,
  type TextSpan,
} from "./document";
import {
  type FocusDefaults,
  type FocusOptions,
  type FocusState,
  isSameSpan,
  moveFocus,
  NO_FOCUS,
} from "./focus";
import { type StyledChar } from "./highlight";
import { type EditOptions, EditPlan } from "./plan";
import { type CodeTarget, findInCode, findLinesInCode, type TextRange } from "./target";
import { type Caret, restingText, type Segment, type Timeline, valueAt } from "./timeline";

/** Milliseconds for each step of growing or scrolling during an edit. */
const GROW_STEP_DURATION = 200;

/** A place in the text: before or after a target, at a line's end, or on a new line by one. */
export type InsertionPoint =
  | { readonly before: CodeTarget }
  | { readonly after: CodeTarget }
  | { readonly endOfLine: number }
  | { readonly beforeLine: number }
  | { readonly afterLine: number };

type AnimatedProps = "text" | "focus" | "caret" | "lines" | "cols" | "scrollTop";

export interface ViewConfig {
  /** The kind of block to draw: `CodeBlock` or `TerminalBlock`. */
  readonly create: typeof CodeBlock;
  /** How it looks, apart from what the view animates. */
  readonly block: Omit<BlockSettings, AnimatedProps>;
  /** Lines of text to start with. */
  readonly lines: readonly (readonly StyledChar[])[];
  /** The color of text that has no other, and of spaces added for indentation. */
  readonly plainColor: Color;
  readonly size: { readonly lines: number; readonly cols: number };
  /** When the block grows to fit text: before an edit, during it, or never. */
  readonly grow: "before" | "during" | "never";
  /** The most lines and columns it grows to, past which it scrolls. */
  readonly maxSize: { readonly lines: number | null; readonly cols: number | null };
  /** Whether edits scroll to keep the last line in view, as a terminal does. */
  readonly autoScroll: boolean;
  /** Whether the caret shows from the start, like a terminal's. */
  readonly isCaretVisible: boolean;
  readonly tabSize: number;
  readonly focus: FocusDefaults;
}

/** The animations that `Code` and `Terminal` share. */
export interface BlockMethods {
  /** Moves the focus to this text, or to several parts of it at once. */
  focus(
    target: CodeTarget | readonly CodeTarget[],
    options?: Partial<FocusOptions>,
  ): UnitSlideAnimation[];
  /** Focuses on more text, keeping what's already in focus. */
  addFocus(
    target: CodeTarget | readonly CodeTarget[],
    options?: Partial<FocusOptions>,
  ): UnitSlideAnimation[];
  /** Hides every highlight and undims the text. */
  unfocus(options?: Partial<FocusOptions>): UnitSlideAnimation[];
  /** Hides the caret. */
  hideCaret(options?: { duration?: number }): UnitSlideAnimation[];
  /** Scrolls so that a line, counting from 1, is at the top. */
  scroll(line: number, options?: { duration?: number }): UnitSlideAnimation[];
  /** Changes how many lines and columns are visible. */
  resize(
    size: { lines?: number; cols?: number },
    options?: { duration?: number },
  ): UnitSlideAnimation[];
}

export interface TextView extends BlockMethods {
  /** The block, to add to a slide. */
  readonly group: Block;
  /** The text as it is after every animation made so far. */
  readonly rows: readonly Row[];
  readonly text: string;

  find(target: CodeTarget): TextRange;
  pointOf(at: InsertionPoint): number;
  checkLine(line: number): number;
  lineIndent(line: number): number;
  indentAfter(line: number): number;
  edit(o: EditOptions, build: (plan: EditPlan) => void): UnitSlideAnimation[];
  showCaret(at?: InsertionPoint, options?: { duration?: number }): UnitSlideAnimation[];
}

const cap = (value: number, max: number | null) => (max === null ? value : Math.min(value, max));
const lineCount = (rows: readonly Row[]) => rows.length;
const longest = (rows: readonly Row[]) =>
  rows.reduce((most, row) => Math.max(most, row.chars.length), 0);

const mostIn = (versions: readonly (readonly Row[])[], measure: (rows: readonly Row[]) => number) =>
  versions.reduce((most, rows) => Math.max(most, measure(rows)), 0);

/**
 * The size for a block to grow to before an edit: bigger by as much as the text gets bigger than
 * both the block and the text before the edit. A block showing only part of its text keeps showing
 * only part of it.
 */
function roomFor(visible: number, before: number, most: number, max: number | null) {
  const added = Math.max(0, most - Math.max(visible, before));
  return Math.max(visible, cap(visible + added, max));
}

/**
 * A block of animated text, the base of Code and Terminal. It keeps track of the text, focus, caret,
 * size, and scroll after each animation it makes, so that the next one starts from there. Each is a
 * property of the block with animations of its own, so changes to different ones can play together.
 */
export function createTextView(config: ViewConfig): TextView {
  let rows: readonly Row[] = (config.lines.length > 0 ? config.lines : [[]]).map((line) =>
    newRow(newChars(line)),
  );
  let focus: FocusState = NO_FOCUS;
  let size = { ...config.size };
  /** The 0-based line at the top of the view. */
  let scrollTop = 0;
  let caret = {
    visible: config.isCaretVisible,
    rowId: rows.at(-1)!.id,
    col: rows.at(-1)!.chars.length,
  };
  /** Where the caret is drawn, on the first line if its own is gone. */
  const restingCaret = (): Caret => ({
    line: Math.max(
      0,
      rows.findIndex((row) => row.id === caret.rowId),
    ),
    col: caret.col,
    opacity: caret.visible ? 1 : 0,
  });

  const group = config.create({
    ...config.block,
    text: restingText(rows),
    focus,
    caret: restingCaret(),
    ...size,
    scrollTop,
  });
  const animate = (
    props: Partial<BlockProps>,
    duration: number,
    easing = Easing.CUBIC,
  ): UnitSlideAnimation => Animate(group, props, { duration, easing });

  // Positions

  const currentText = () => rowsText(rows);
  const checkLine = (line: number) => {
    if (!Number.isInteger(line) || line < 1 || line > rows.length) {
      throw new Error(`There's no line ${line}: the text has lines 1 to ${rows.length}.`);
    }
    return line;
  };
  const lineIndent = (line: number) => indentLength(lineText(rows[checkLine(line) - 1]!));
  /** Indentation for a new line after this one: one level deeper if it opens a block. */
  const indentAfter = (line: number) =>
    lineIndent(line) + (/[:{([]\s*$/.test(lineText(rows[line - 1]!)) ? config.tabSize : 0);

  const find = (target: CodeTarget): TextRange => findInCode(currentText(), target);

  function pointOf(at: InsertionPoint): number {
    const text = currentText();
    if ("before" in at) return find(at.before).start;
    if ("after" in at) return find(at.after).end;
    if ("endOfLine" in at) return findLinesInCode(text, at.endOfLine, at.endOfLine).end;
    if ("beforeLine" in at) {
      checkLine(at.beforeLine);
      return findLinesInCode(text, at.beforeLine, at.beforeLine).start;
    }
    return findLinesInCode(text, at.afterLine, at.afterLine).end;
  }

  // Focus

  /** The characters in a range, leaving out newlines. */
  function spanOfRange({ start, end }: TextRange): TextSpan {
    const uids = rows.flatMap((row, i) => {
      const line = row.chars.map((c) => c.uid);
      return i > 0 ? [null, ...line] : line;
    });
    return spanOf(uids.slice(start, end).filter((uid) => uid !== null));
  }

  function setFocus(
    target: CodeTarget | readonly CodeTarget[],
    options: Partial<FocusOptions>,
    add: boolean,
  ): UnitSlideAnimation[] {
    const targets = Array.isArray(target) ? target : [target as CodeTarget];
    // In order, without any repeats
    const spans = targets
      .map(find)
      .sort((a, b) => a.start - b.start || a.end - b.end)
      .map((range) => ({ span: spanOfRange(range) }))
      .filter(({ span }) => span.uids.length > 0);
    const unique = spans.filter((a, i) => i === spans.findIndex((b) => isSameSpan(a, b)));
    const o = { ...config.focus, ...options };
    focus = moveFocus(sortSpots(focus.spots), unique, o, add);
    return [animate({ focus }, o.duration, o.easing)];
  }

  // Editing

  /** How the block grows and scrolls to fit the text as it's added, as a terminal does. */
  function fitAlong(timeline: Timeline) {
    const steps = { lines: [], cols: [], scrollTop: [] } as Record<
      "lines" | "cols" | "scrollTop",
      Segment[]
    >;
    const start = { ...size, scrollTop };
    const end = { ...start };
    for (const version of timeline.versions()) {
      const next = { ...end };
      if (config.grow === "during") {
        next.lines = Math.max(end.lines, cap(version.rows.length, config.maxSize.lines));
        next.cols = Math.max(end.cols, cap(longest(version.rows), config.maxSize.cols));
      }
      if (config.autoScroll) next.scrollTop = Math.max(0, version.rows.length - next.lines);
      // Changes for text that moves happen during the move, and others just after
      const time = version.start;
      const duration = version.end > time ? version.end - time : GROW_STEP_DURATION;
      for (const key of ["lines", "cols", "scrollTop"] as const) {
        if (next[key] === end[key]) continue;
        const from = valueAt(start[key], steps[key], time);
        steps[key].push({ time, duration, from, to: next[key], easing: Easing.CUBIC });
        end[key] = next[key];
      }
    }
    return { start, steps, end };
  }

  /**
   * Plans an edit, and makes the animation that plays it. Its interpolator says what the block's
   * text, caret, size, and scroll are at each moment, so drawing the block only looks at those.
   */
  function edit(o: EditOptions, build: (plan: EditPlan) => void): UnitSlideAnimation[] {
    const plan = new EditPlan(rows, caret, o, config.plainColor);
    build(plan);
    const { timeline } = plan;
    let duration = plan.finish();
    if (duration <= 0 && timeline.keyframes.length === 1) return [];

    const animations: UnitSlideAnimation[] = [];
    let delay = 0;
    if (config.grow === "before") {
      // Make room first, for what the edit adds to the text
      const versions = timeline.keyframes.map((keyframe) => keyframe.rows);
      const lines = roomFor(
        size.lines,
        rows.length,
        mostIn(versions, lineCount),
        config.maxSize.lines,
      );
      const cols = roomFor(
        size.cols,
        longest(rows),
        mostIn(versions, longest),
        config.maxSize.cols,
      );
      if (lines > size.lines || cols > size.cols) {
        delay = 500;
        animations.push(...resize({ lines, cols }, { duration: delay }));
      }
    }

    if (o.unfocus && focus.spots.length > 0) {
      animations.push(animate({ focus: NO_FOCUS }, focus.fadeDuration));
      focus = NO_FOCUS;
    }
    // Leave time for the focus to fade if its text is deleted
    const remaining = focus.spots.filter(({ span }) => {
      const deleted = timeline.deletedAt(span);
      if (deleted !== null) duration = Math.max(duration, deleted + focus.fadeDuration);
      return deleted === null;
    });
    focus = { ...focus, spots: remaining };

    rows = plan.rows;
    const mark = timeline.caretMark;
    if (mark !== null) {
      caret = { visible: timeline.caretVisible, rowId: mark.rowId, col: mark.col };
    }

    const { start, steps, end } = fitAlong(timeline);
    size = { lines: end.lines, cols: end.cols };
    scrollTop = end.scrollTop;

    // What each property ends as, and what it is at each moment before that
    const props: Partial<Record<AnimatedProps, unknown>> = { text: restingText(rows) };
    const moments: Partial<Record<string, (ms: number) => unknown>> = {
      text: (ms) => timeline.textAt(ms),
    };
    if (mark !== null) {
      props.caret = restingCaret();
      moments.caret = (ms) => timeline.caretAt(ms);
    }
    for (const key of ["lines", "cols", "scrollTop"] as const) {
      const segments = steps[key];
      if (segments.length === 0) continue;
      props[key] = end[key];
      moments[key] = (ms) => valueAt(start[key], segments, ms);
      duration = Math.max(duration, ...segments.map((s) => s.time + s.duration));
    }
    if (duration <= 0) {
      return [...animations, Update(group, props as Partial<BlockProps>, { delay })];
    }
    // The animation includes any wait for room, so that a focus on text that this adds can tell it's
    // coming, rather than gone
    const total = delay + duration;
    animations.push(
      Animate(group, props as Partial<BlockProps>, {
        duration: total,
        easing: Easing.LINEAR,
        interpolators: [
          {
            check: (_value, key): _value is unknown => key in moments,
            interpolate: (_from, _to, p, key) => moments[key!]!(Math.max(0, p * total - delay)),
          },
        ],
      }),
    );
    return animations;
  }

  function resize(
    next: { lines?: number; cols?: number },
    options: { duration?: number } = {},
  ): UnitSlideAnimation[] {
    size = { ...size, ...next };
    return [animate(next, options.duration ?? 500)];
  }

  /** Spots in the order their text is in now, which edits can change. */
  const sortSpots = (spots: FocusState["spots"]) =>
    spots
      .map((spot) => ({ spot, at: locateSpan(rows, spot.span)! }))
      .sort((a, b) => a.at.from.line - b.at.from.line || a.at.from.col - b.at.from.col)
      .map(({ spot }) => spot);

  return {
    group,
    get rows() {
      return rows;
    },
    get text() {
      return currentText();
    },
    find,
    pointOf,
    checkLine,
    lineIndent,
    indentAfter,
    edit,
    focus: (target, options = {}) => setFocus(target, options, false),
    addFocus: (target, options = {}) => setFocus(target, options, true),
    unfocus: (options = {}) => {
      if (focus.spots.length === 0) return [];
      const { duration, easing } = { ...focus.spots.at(-1)!.style, ...options };
      focus = NO_FOCUS;
      return [animate({ focus }, duration, easing)];
    },
    showCaret: (at, options = {}) => {
      const duration = options.duration ?? 250;
      const wasVisible = caret.visible;
      if (at === undefined) {
        const row = rows[restingCaret().line]!;
        caret = { rowId: row.id, col: Math.min(caret.col, row.chars.length), visible: true };
      } else {
        const before = currentText().slice(0, pointOf(at)).split("\n");
        const row = rows[before.length - 1]!;
        caret = { rowId: row.id, col: before.at(-1)!.length, visible: true };
      }
      return [animate({ caret: restingCaret() }, wasVisible ? duration : Math.min(duration, 150))];
    },
    hideCaret: (options = {}) => {
      if (!caret.visible) return [];
      caret = { ...caret, visible: false };
      return [animate({ caret: restingCaret() }, options.duration ?? 150)];
    },
    scroll: (line, options = {}) => {
      scrollTop = line - 1;
      return [animate({ scrollTop }, options.duration ?? 600)];
    },
    resize,
  };
}

/** Digits needed for line numbers up to `lastLine`. */
export const digitsFor = (lastLine: number) => String(lastLine).length;
