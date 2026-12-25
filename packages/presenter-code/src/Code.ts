import { type Anchor, type Color, Easing, type UnitSlideAnimation } from "presenter";

import { type Block, CodeBlock } from "./block";
import { type WindowOptions, windowOptions } from "./chrome";
import { DEFAULT_CODE_THEME, DEFAULT_FONT_FAMILY } from "./defaults";
import { diffCode, findInlineMoves, type Hunk, planLineMoves } from "./diff";
import {
  type Char,
  indentLength,
  type Item,
  lineText,
  newChars,
  normalizeCode,
  normalizeWhitespace,
  type Row,
  rowsText,
  splitChars,
  toItems,
  toRows,
} from "./document";
import { type FocusOptions } from "./focus";
import {
  type CodeLanguage,
  type CodeTheme,
  highlightCode,
  type StyledChar,
  type StyledLines,
} from "./highlight";
import { type CaretMode, type EditOptions } from "./plan";
import { type CodeTarget, findLinesInCode, type TextRange } from "./target";
import { simulateTyping } from "./typing";
import { type BlockMethods, createTextView, digitsFor, type InsertionPoint } from "./view";

export interface CodeProps {
  /** How to highlight the code, like `codeLanguage()` from "presenter-code/shiki". Null for plain text. */
  readonly language: CodeLanguage | null;
  /** Colors for the code and, unless set, its background, line numbers, caret, and focus. */
  readonly theme: CodeTheme;
  /** Remove the blank first line, and shared indentation, of code in a template literal. */
  readonly dedent: boolean;
  /** Spaces for each tab. */
  readonly tabSize: number;
  /** Whether the code starts out unwritten, ready for `write()`. */
  readonly hidden: boolean;
  /** Visible lines at first. Defaults to fit the code and every version in `fit`. */
  readonly lines: number | null;
  /** Visible columns at first. Defaults to fit the code and every version in `fit`. */
  readonly cols: number | null;
  /** Other versions of the code to make room for from the start. */
  readonly fit: readonly (string | StyledLines)[];
  /** Whether edits that need more room grow the block first. */
  readonly grow: boolean;
  /** A title bar with window buttons, and an optional title like a file name. */
  readonly window: boolean | Partial<WindowOptions>;
  /** The font of a window's title, unless `window` has its own. */
  readonly titleFontFamily: string;

  readonly x: number;
  readonly y: number;
  readonly anchor: Anchor;
  readonly opacity: number;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly lineSpacing: number;
  readonly padding: number;
  readonly backgroundColor: Color | null;
  readonly backgroundRounding: number;
  readonly isBackgroundVisible: boolean;
  readonly lineNumbers: boolean;
  readonly lineNumberColor: Color;
  readonly firstLineNumber: number;

  /** When the typing caret shows, unless an edit says otherwise. */
  readonly caret: CaretMode;
  readonly caretColor: Color;
  readonly caretWidth: number;

  /** Defaults for every edit. */
  readonly edits: Partial<EditOptions>;
  /** Defaults for every focus. */
  readonly focus: Partial<FocusOptions>;
}

export interface MoveOptions extends EditOptions {
  /**
   * Spaces of indentation for the first moved line; the rest keep theirs relative to it. Defaults
   * to match the code where they land.
   */
  readonly indent: number;
}

export interface InsertOptions extends EditOptions {
  /**
   * Spaces of indentation for the first inserted line, with `beforeLine` or `afterLine`; the rest
   * keep theirs relative to it. Defaults to match the code where they go.
   */
  readonly indent: number;
}

export interface Code extends BlockMethods {
  /**
   * Add this to the slide's objects. It's one object, with properties like `x`, `opacity`,
   * `fontSize`, and `backgroundColor` to animate.
   */
  readonly group: Block;
  /** The code as it is after every animation made so far. */
  readonly code: string;

  /** Finds code in the current version, as `focus` and the edits do. */
  find(target: CodeTarget): TextRange;

  /** Types the code given when the block was made. */
  write(options?: Partial<EditOptions>): UnitSlideAnimation[];
  /** Deletes all of the code. */
  erase(options?: Partial<EditOptions>): UnitSlideAnimation[];
  /** Changes the code into this version: moves what moved, then types and deletes the rest. */
  to(code: string | StyledLines, options?: Partial<EditOptions>): UnitSlideAnimation[];
  /** Replaces the code that `target` finds. */
  replace(target: CodeTarget, text: string, options?: Partial<EditOptions>): UnitSlideAnimation[];
  /** Types text at a point in the code. New lines are indented like the line next to them. */
  insert(text: string, at: InsertionPoint, options?: Partial<InsertOptions>): UnitSlideAnimation[];
  /** Deletes the code that `target` finds. Whole lines, for `{ line }` and `{ lines }`. */
  remove(target: CodeTarget, options?: Partial<EditOptions>): UnitSlideAnimation[];
  /**
   * Moves code: whole lines, for `{ line }` or `{ lines }` to `{ beforeLine }` or `{ afterLine }`,
   * and otherwise text within lines.
   */
  move(
    target: CodeTarget,
    to: InsertionPoint,
    options?: Partial<MoveOptions>,
  ): UnitSlideAnimation[];

  /** Shows the caret, or moves it, at a point in the code or where it last was. */
  showCaret(at?: InsertionPoint, options?: { duration?: number }): UnitSlideAnimation[];
}

/** Code and its colors. */
interface Version {
  readonly text: string;
  readonly lines: StyledChar[][];
}

const isLineTarget = (
  target: CodeTarget,
): target is { line: number } | { lines: readonly [number, number] } =>
  typeof target === "object" &&
  !(target instanceof RegExp) &&
  ("line" in target || "lines" in target);

const range = (start: number, end: number) =>
  Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);

export function Code(source: string | StyledLines, props: Partial<CodeProps> = {}): Code {
  const {
    language = null,
    theme = DEFAULT_CODE_THEME,
    dedent = true,
    tabSize = 4,
    hidden = false,
    fit = [],
    grow = true,
    fontSize = 100,
    lineNumbers = false,
    firstLineNumber = 1,
    caret = "typing",
  } = props;

  function parse(input: string | StyledLines): Version {
    if (typeof input !== "string") {
      // Characters like emoji might not be split yet
      const lines = input.map((line) =>
        line.flatMap((c) => splitChars(c.char).map((char) => ({ ...c, char }))),
      );
      return { text: lines.map((line) => line.map((c) => c.char).join("")).join("\n"), lines };
    }
    const text = normalizeCode(input, { dedent, tabSize });
    return { text, lines: highlightCode(text, language, theme) };
  }
  const editor = theme.editor;
  const plainColor = editor.foreground;

  const initial = parse(source);
  const versions = [initial, ...fit.map(parse)];
  const mostLines = Math.max(...versions.map((v) => v.lines.length));

  const view = createTextView({
    create: CodeBlock,
    block: {
      x: props.x ?? 0,
      y: props.y ?? 0,
      ...(props.anchor !== undefined && { anchor: props.anchor }),
      opacity: props.opacity ?? 1,
      fontFamily: props.fontFamily ?? DEFAULT_FONT_FAMILY,
      fontSize,
      lineSpacing: props.lineSpacing ?? 1.15,
      padding: props.padding ?? null,
      backgroundColor: props.backgroundColor ?? editor.background,
      backgroundRounding: props.backgroundRounding ?? null,
      isBackgroundVisible: props.isBackgroundVisible ?? true,
      window: windowOptions(props.window, editor, props.titleFontFamily),
      lineNumbers: lineNumbers
        ? { first: firstLineNumber, digits: digitsFor(firstLineNumber + mostLines - 1) }
        : null,
      lineNumberColor: props.lineNumberColor ?? editor.lineNumber,
      caretStyle: "bar",
      caretColor: props.caretColor ?? editor.caret,
      caretWidth: props.caretWidth ?? null,
    },
    lines: hidden ? [] : initial.lines,
    plainColor,
    size: {
      lines: props.lines ?? mostLines,
      cols:
        props.cols ?? Math.max(1, ...versions.flatMap((v) => v.lines.map((line) => line.length))),
    },
    grow: grow ? "before" : "never",
    maxSize: { lines: null, cols: null },
    autoScroll: false,
    isCaretVisible: false,
    tabSize,
    focus: {
      shape: "hug",
      dim: 0.4,
      highlight: true,
      color: editor.selection,
      paddingX: null,
      paddingY: null,
      rounding: null,
      duration: 600,
      easing: Easing.CUBIC,
      ...props.focus,
    },
  });
  const editDefaults: EditOptions = {
    transition: "type",
    msPerChar: 35,
    msPerDelete: 20,
    pauseBetweenEdits: 300,
    instantIndent: true,
    shiftDuration: 250,
    moves: true,
    moveDuration: 900,
    unfocus: false,
    caret,
    duration: null,
    ...props.edits,
  };

  const colorsOf = (version: Version) =>
    version.lines.flatMap((line, i) => [
      ...(i > 0 ? [plainColor] : []),
      ...line.map((c) => c.color),
    ]);

  /** Gives every character the color it has in `version`, which has the same text. */
  const recolor = (target: readonly Row[], version: Version): Row[] =>
    target.map((row, i) => ({
      ...row,
      chars: row.chars.map((c, col) => ({
        ...c,
        color: version.lines[i]?.[col]?.color ?? c.color,
      })),
    }));

  /** Rehighlights rearranged code, or keeps its colors if there's no language. */
  const versionOf = (target: readonly Row[]): Version => {
    const text = rowsText(target);
    return {
      text,
      lines:
        language !== null
          ? highlightCode(text, language, theme)
          : target.map((row) => row.chars.map(({ char, color }) => ({ char, color }))),
    };
  };

  function reindent(row: Row, indent: number): Row {
    const current = indentLength(lineText(row));
    if (current === indent || row.chars.length === current) {
      return row;
    }
    const spaces: StyledChar[] = Array.from({ length: indent }, () => ({
      char: " ",
      color: plainColor,
    }));
    return { id: row.id, chars: [...newChars(spaces), ...row.chars.slice(current)] };
  }

  /** Moves lines that moved in `next`, and reindents lines whose indentation changed. */
  function applyLineMoves(from: readonly Row[], next: string) {
    const plan = planLineMoves(rowsText(from), next);
    if (plan === null) return null;
    const moved = new Set(plan.moved.flatMap((i) => from[i]!.chars.map((c) => c.uid)));
    const rows = plan.order.map((i) => {
      const indent = plan.indents[i];
      return indent === null || indent === undefined ? from[i]! : reindent(from[i]!, indent.length);
    });
    return { rows, moved };
  }

  /** Moves ranges of text to other points, as in swapping two words. */
  function rearrange(
    from: readonly Row[],
    moves: readonly { start: number; end: number; destination: number }[],
  ): { rows: Row[]; moved: Set<number> } {
    const items = toItems(from, plainColor);
    const isMoving = new Set(moves.flatMap((m) => range(m.start, m.end)));
    const result: Item[] = [];
    for (let i = 0; i <= items.length; i++) {
      for (const m of moves) {
        if (m.destination === i) result.push(...items.slice(m.start, m.end));
      }
      if (i < items.length && !isMoving.has(i)) result.push(items[i]!);
    }
    const moved = new Set(moves.flatMap((m) => items.slice(m.start, m.end).map((c) => c.uid)));
    return { rows: toRows(from[0]!.id, result), moved };
  }

  function applyInlineMoves(from: readonly Row[], next: string, ontoNewLines: boolean) {
    const moves = findInlineMoves(rowsText(from), next, ontoNewLines);
    return moves.length > 0 ? rearrange(from, moves) : null;
  }

  /** Edits the code into `next`: moves what moved, then types or morphs the rest. */
  function editTo(
    next: Version,
    options: Partial<EditOptions>,
    hunksFor: (text: string) => Hunk[] = (text) => diffCode(text, next.text),
  ): UnitSlideAnimation[] {
    const o = { ...editDefaults, ...options };
    return view.edit(o, (ed) => {
      let stage = ed.rows;
      const moved = new Set<number>();
      if (o.moves) {
        // A morph moves everything at once, so code can move onto lines it adds
        const isMorph = o.transition === "morph";
        for (const apply of [
          applyLineMoves,
          (rows: readonly Row[], text: string) => applyInlineMoves(rows, text, isMorph),
        ]) {
          const result = apply(stage, next.text);
          if (result !== null) {
            stage = result.rows;
            result.moved.forEach((uid) => moved.add(uid));
          }
        }
      }
      const hunks = hunksFor(rowsText(stage));
      const newColors = colorsOf(next);
      if (o.transition === "morph") {
        const typed = simulateTyping(stage, hunks, newColors, plainColor, o);
        ed.transition(typed, moved, o.moveDuration, true);
        return;
      }
      if (stage !== ed.rows) {
        ed.transition(stage, moved, o.moveDuration, false);
        if (hunks.length > 0) ed.wait(o.pauseBetweenEdits);
      }
      ed.type(hunks, newColors);
    });
  }

  /** Replaces a range with exactly this text, without diffing. */
  function editRange(target: TextRange, text: string, options: Partial<EditOptions>) {
    const current = view.text;
    const nextText = current.slice(0, target.start) + text + current.slice(target.end);
    let lines: StyledChar[][];
    if (language !== null) {
      lines = highlightCode(nextText, language, theme);
    } else {
      // No language: keep the code's existing colors
      const flat: (Char | null)[] = view.rows.flatMap((row, index) =>
        index > 0 ? [null, ...row.chars] : [...row.chars],
      );
      const typed = highlightCode(text, null, theme).flatMap((line, i) =>
        i > 0 ? [null, ...line] : line,
      );
      lines = [[]];
      for (const c of [...flat.slice(0, target.start), ...typed, ...flat.slice(target.end)]) {
        if (c === null) lines.push([]);
        else lines.at(-1)!.push({ char: c.char, color: c.color });
      }
    }
    return editTo({ text: nextText, lines }, { moves: false, ...options }, () => [
      {
        start: target.start,
        deleteCount: target.end - target.start,
        insert: text,
        newStart: target.start,
      },
    ]);
  }

  /** Indents each line of text, unless it's indented already. */
  const indentText = (text: string, indent: number) =>
    /^\s/.test(text)
      ? text
      : text
          .split("\n")
          .map((line) => (line.trim() === "" ? line : " ".repeat(indent) + line))
          .join("\n");

  /** Indents the first line of text this much, and the rest relative to it. */
  const setIndent = (text: string, indent: number) => {
    const lines = text.split("\n");
    const first = indentLength(lines[0]!);
    return lines
      .map((line) =>
        line.trim() === ""
          ? line
          : " ".repeat(Math.max(0, indentLength(line) - first + indent)) + line.trimStart(),
      )
      .join("\n");
  };

  function move(
    target: CodeTarget,
    to: InsertionPoint,
    options: Partial<MoveOptions> = {},
  ): UnitSlideAnimation[] {
    const { indent, ...editOptions } = options;
    const o = { ...editDefaults, ...editOptions };
    const rows = view.rows;
    const isToLine = "beforeLine" in to || "afterLine" in to;
    let result: { rows: Row[]; moved: Set<number> };
    if (isLineTarget(target) && isToLine) {
      const [first, last] = "line" in target ? [target.line, target.line] : target.lines;
      view.checkLine(first);
      view.checkLine(last);
      const line = view.checkLine("beforeLine" in to ? to.beforeLine : to.afterLine);
      if (line >= first && line <= last) {
        throw new Error(`Can't move lines ${first} to ${last} next to line ${line}, inside them.`);
      }
      const lines = rows.slice(first - 1, last);
      const others = rows.filter((_, i) => i < first - 1 || i >= last);
      const at = others.indexOf(rows[line - 1]!) + ("afterLine" in to ? 1 : 0);
      const firstIndent = indentLength(lineText(lines[0]!));
      const newIndent =
        indent ?? ("afterLine" in to ? view.indentAfter(line) : view.lineIndent(line));
      const moving = lines.map((row) =>
        reindent(row, Math.max(0, indentLength(lineText(row)) + newIndent - firstIndent)),
      );
      result = {
        rows: [...others.slice(0, at), ...moving, ...others.slice(at)],
        moved: new Set(lines.flatMap((row) => row.chars.map((c) => c.uid))),
      };
    } else if (isToLine) {
      throw new Error(
        "To move whole lines, move { line } or { lines }. To move code within lines, move it to { before } or { after } some code.",
      );
    } else {
      const { start, end } = view.find(target);
      const destination = view.pointOf(to);
      if (destination > start && destination < end) {
        throw new Error("Can't move code to a point inside itself.");
      }
      result = rearrange(rows, [{ start, end, destination }]);
    }
    const next = recolor(result.rows, versionOf(result.rows));
    return view.edit(o, (ed) => ed.transition(next, result.moved, o.moveDuration, false));
  }

  return {
    group: view.group,
    get code() {
      return view.text;
    },
    find: view.find,
    write: (options = {}) => editTo(initial, options),
    erase: (options = {}) =>
      editTo({ text: "", lines: [[]] }, { msPerDelete: 8, moves: false, ...options }, (text) =>
        text === "" ? [] : [{ start: 0, deleteCount: text.length, insert: "", newStart: 0 }],
      ),
    to: (code, options = {}) => editTo(parse(code), options),
    replace: (target, text, options = {}) =>
      editRange(view.find(target), normalizeWhitespace(text, tabSize), options),
    insert: (inserted, at, options = {}) => {
      const { indent, ...editOptions } = options;
      const text = normalizeWhitespace(inserted, tabSize);
      const point = view.pointOf(at);
      const place = (defaultIndent: number) =>
        indent === undefined ? indentText(text, defaultIndent) : setIndent(text, indent);
      const typed =
        "afterLine" in at
          ? "\n" + place(view.indentAfter(at.afterLine))
          : "beforeLine" in at
            ? place(view.lineIndent(at.beforeLine)) + "\n"
            : text;
      return editRange({ start: point, end: point }, typed, editOptions);
    },
    remove: (target, options = {}) => {
      const current = view.text;
      let removed = view.find(target);
      if (isLineTarget(target)) {
        const [first, last] = "line" in target ? [target.line, target.line] : target.lines;
        const lines = findLinesInCode(current, first, last);
        // Also remove the newline before the lines, or after them if they're first
        removed =
          lines.start > 0
            ? { start: lines.start - 1, end: lines.end }
            : { start: 0, end: Math.min(lines.end + 1, current.length) };
      }
      return editRange(removed, "", options);
    },
    move,
    focus: view.focus,
    addFocus: view.addFocus,
    unfocus: view.unfocus,
    showCaret: view.showCaret,
    hideCaret: view.hideCaret,
    scroll: view.scroll,
    resize: view.resize,
  };
}
