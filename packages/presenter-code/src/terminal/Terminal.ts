import { type Anchor, type Color, Easing, type UnitSlideAnimation } from "presenter";

import { type Block, type CaretStyle, TerminalBlock } from "../block";
import { type WindowOptions, windowOptions } from "../chrome";
import { DEFAULT_FONT_FAMILY, DEFAULT_TERMINAL_THEME } from "../defaults";
import { diffCode, type Hunk } from "../diff";
import { lineText, type Row, rowsText, splitChars, toItems } from "../document";
import { type FocusOptions } from "../focus";
import { type StyledChar } from "../highlight";
import { type CaretMode, type EditOptions, type EditPlan } from "../plan";
import { type CodeTarget, type TextRange } from "../target";
import { type BlockMethods, createTextView } from "../view";
import { type AnsiState } from "./ansi";
import {
  createColorizer,
  type TerminalColor,
  type TerminalColorName,
  type TerminalLine,
  type TerminalTheme,
} from "./colors";

/**
 * One step of a program's output:
 *
 * - A line, like `"Done"` or `{ text: "PASS", color: "green" }`, printed with a newline.
 * - `{ write }` prints a line with no newline, so later output continues it.
 * - `{ wait }` pauses for some milliseconds.
 * - `{ input }` is typed by the user, followed by Enter.
 */
export type OutputStep =
  | TerminalLine
  | { readonly write: TerminalLine }
  | { readonly wait: number }
  | { readonly input: string };

/** One line of output, or a list of steps. */
export type Output = TerminalLine | readonly OutputStep[];

/** Output as steps. A list is always steps, never one line's pieces. */
const stepsOf = (output: Output | undefined): readonly OutputStep[] =>
  output === undefined ? [] : Array.isArray(output) ? output : [output as TerminalLine];

export interface TerminalOptions extends EditOptions {
  /** Milliseconds between lines of output, or 0 for each step's lines to appear at once. */
  readonly msPerLine: number;
  /** Milliseconds after Enter before the output, and after the output before the prompt. */
  readonly delay: number;
  /** Milliseconds for output to fade away when clearing or rerunning. */
  readonly clearDuration: number;
  /** The prompt from now on, like a new directory after `cd`. */
  readonly prompt?: TerminalLine | null;
  /** Whether a prompt follows the output. Without one, the caret waits below it. */
  readonly showPrompt: boolean;
}

export interface TerminalProps {
  /** Text before each command, or null for none. Colored `promptColor` unless it has its own. */
  readonly prompt: TerminalLine | null;
  /** Output on the screen at first, above the first prompt, as for `print`. */
  readonly text: Output;
  /** Visible lines at first. Defaults to fitting the text. */
  readonly lines: number | null;
  /** Visible columns at first. */
  readonly cols: number;
  /** Whether output that needs more room makes the terminal taller and wider as it appears. */
  readonly grow: boolean;
  /** The most lines it grows to. After that, it scrolls. */
  readonly maxLines: number | null;
  /** The most columns it grows to. Longer lines are cut off. */
  readonly maxCols: number | null;
  /** A title bar with window buttons, and a title if given. */
  readonly window: boolean | Partial<WindowOptions>;
  /** The font of a window's title, unless `window` has its own. */
  readonly titleFontFamily: string;

  /** Colors for the terminal, unless they're set below. */
  readonly theme: TerminalTheme;
  /** The color of output that isn't given another. */
  readonly color: TerminalColor;
  /** The color of the prompt, unless it's given another. Defaults to green. */
  readonly promptColor: TerminalColor;
  /** The color of typed commands and input. */
  readonly inputColor: TerminalColor;
  /** Changes to the named colors, like `{ green: Color("#00ff00") }`. */
  readonly colors: Partial<Record<TerminalColorName, Color>>;

  readonly x: number;
  readonly y: number;
  readonly anchor: Anchor;
  readonly opacity: number;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly lineSpacing: number;
  readonly padding: number;
  readonly backgroundColor: Color;
  readonly backgroundRounding: number;
  readonly isBackgroundVisible: boolean;

  /** When the caret shows. Defaults to always. */
  readonly caret: CaretMode;
  /** A box behind a character by default, or a bar between characters. */
  readonly caretStyle: CaretStyle;
  readonly caretColor: TerminalColor;
  /** The width of a bar caret. */
  readonly caretWidth: number;

  /** Defaults for every animation. */
  readonly edits: Partial<TerminalOptions>;
  /** Defaults for every focus. */
  readonly focus: Partial<FocusOptions>;
}

export interface Terminal extends BlockMethods {
  /**
   * Add this to the slide's objects. It's one object, with properties like `x`, `opacity`,
   * `fontSize`, and `backgroundColor` to animate.
   */
  readonly group: Block;
  /** Everything on the screen, after every animation made so far, without color codes. */
  readonly text: string;
  /** What's been typed after the prompt so far. */
  readonly input: string;

  /** Finds text on the screen, as `focus` does. */
  find(target: CodeTarget): TextRange;

  /** Types a command, presses Enter, prints its output, and shows the prompt again. */
  run(command: string, output?: Output, options?: Partial<TerminalOptions>): UnitSlideAnimation[];
  /** Types at the caret, without pressing Enter. */
  type(text: string, options?: Partial<TerminalOptions>): UnitSlideAnimation[];
  /** Presses Enter, prints output, and shows the prompt again. */
  enter(output?: Output, options?: Partial<TerminalOptions>): UnitSlideAnimation[];
  /** Changes what's been typed after the prompt, deleting and typing only what's different. */
  edit(command: string, options?: Partial<TerminalOptions>): UnitSlideAnimation[];
  /** Runs the last command again as `command`: its output fades and it's edited in place. */
  rerun(command: string, output?: Output, options?: Partial<TerminalOptions>): UnitSlideAnimation[];
  /** Prints output, as a program does, with no prompt after it. */
  print(output: Output, options?: Partial<TerminalOptions>): UnitSlideAnimation[];
  /** Clears the screen except the line with the caret, which moves to the top. */
  clear(options?: Partial<TerminalOptions>): UnitSlideAnimation[];

  /** Shows the caret at the end of the screen. */
  showCaret(options?: { duration?: number }): UnitSlideAnimation[];
}

export function Terminal(props: Partial<TerminalProps> = {}): Terminal {
  const {
    theme = DEFAULT_TERMINAL_THEME,
    cols = 60,
    grow = true,
    maxLines = 12,
    maxCols = null,
    fontSize = 100,
    caret = "always",
    caretStyle = "block",
  } = props;
  let prompt = props.prompt === undefined ? "$ " : props.prompt;

  const colorizer = createColorizer({ ...theme.colors, ...props.colors });
  const color = colorizer.resolve(props.color ?? theme.foreground);
  const promptColor = colorizer.resolve(props.promptColor ?? "green");
  const inputColor = colorizer.resolve(props.inputColor ?? color);
  const promptChars = () => (prompt === null ? [] : colorizer.charsOf(prompt, promptColor).flat());

  /** The characters a step prints, as lines. The first continues the line the caret is on. */
  function printed(step: TerminalLine | { write: TerminalLine }, state: AnsiState): StyledChar[][] {
    if (typeof step === "object" && "write" in step)
      return colorizer.charsOf(step.write, color, state);
    const lines = colorizer.charsOf(step, color, state);
    // A line that ends with a newline already doesn't get another
    const text =
      typeof step === "string"
        ? step
        : Array.isArray(step)
          ? null
          : (step as { text: string }).text;
    return text?.endsWith("\n") === true ? lines : [...lines, []];
  }

  // The initial screen: any text, then the prompt on its own line
  const lines: StyledChar[][] = [[]];
  const startState: AnsiState = { color: null, isDim: false };
  for (const step of stepsOf(props.text)) {
    if (typeof step === "object" && "wait" in step) continue;
    const [first, ...rest] =
      typeof step === "object" && "input" in step
        ? [splitChars(step.input).map((char) => ({ char, color: inputColor })), []]
        : printed(step, startState);
    lines[lines.length - 1]!.push(...first!);
    lines.push(...rest);
  }
  if (prompt !== null) {
    if (lines.at(-1)!.length > 0) lines.push([]);
    lines[lines.length - 1] = [...lines.at(-1)!, ...promptChars()];
  }

  const view = createTextView({
    create: TerminalBlock,
    block: {
      x: props.x ?? 0,
      y: props.y ?? 0,
      ...(props.anchor !== undefined && { anchor: props.anchor }),
      opacity: props.opacity ?? 1,
      fontFamily: props.fontFamily ?? DEFAULT_FONT_FAMILY,
      fontSize,
      lineSpacing: props.lineSpacing ?? 1.15,
      padding: props.padding ?? null,
      backgroundColor: props.backgroundColor ?? theme.background,
      backgroundRounding: props.backgroundRounding ?? null,
      isBackgroundVisible: props.isBackgroundVisible ?? true,
      window: windowOptions(props.window, theme, props.titleFontFamily),
      lineNumbers: null,
      lineNumberColor: color,
      caretStyle,
      caretColor: colorizer.resolve(props.caretColor ?? theme.caret),
      caretWidth: props.caretWidth ?? null,
    },
    lines,
    plainColor: color,
    size: { lines: props.lines ?? lines.length, cols },
    grow: grow ? "during" : "never",
    maxSize: { lines: maxLines, cols: maxCols },
    autoScroll: true,
    isCaretVisible: prompt !== null && caret !== "never",
    tabSize: 8,
    focus: {
      shape: "hug",
      dim: 0.4,
      highlight: true,
      color: theme.selection,
      paddingX: null,
      paddingY: null,
      rounding: null,
      duration: 600,
      easing: Easing.CUBIC,
      ...props.focus,
    },
  });

  const defaults: TerminalOptions = {
    transition: "type",
    msPerChar: 45,
    msPerDelete: 25,
    pauseBetweenEdits: 300,
    instantIndent: false,
    shiftDuration: 250,
    moves: false,
    moveDuration: 600,
    unfocus: false,
    caret,
    duration: null,
    msPerLine: 0,
    delay: 250,
    clearDuration: 400,
    showPrompt: true,
    ...props.edits,
  };

  /** Where typing after the prompt starts: its line, and the column after the prompt. */
  let inputStart: { rowId: number; col: number } = {
    rowId: view.rows.at(-1)!.id,
    col: view.rows.at(-1)!.chars.length,
  };
  /** Where the last command that was run starts. */
  let lastCommand: { rowId: number; col: number } | null = null;

  const inputOf = (rows: readonly Row[]) => {
    const row = rows.at(-1)!;
    return row.id === inputStart.rowId ? lineText(row).slice(inputStart.col) : lineText(row);
  };

  /** Colors of the text after `hunks`, with what they insert in the input color. */
  function colorsAfter(rows: readonly Row[], hunks: readonly Hunk[]): Color[] {
    const old = toItems(rows, color).map((item) => item.color);
    const colors: Color[] = [];
    let at = 0;
    for (const hunk of hunks) {
      colors.push(...old.slice(at, hunk.start), ...splitChars(hunk.insert).map(() => inputColor));
      at = hunk.start + hunk.deleteCount;
    }
    return [...colors, ...old.slice(at)];
  }

  /** Types text at the end of everything, where the caret is. */
  function typeAtEnd(ed: EditPlan, typed: string) {
    const end = rowsText(ed.rows).length;
    const hunks: Hunk[] = [{ start: end, deleteCount: 0, insert: typed, newStart: end }];
    ed.type(hunks, colorsAfter(ed.rows, hunks));
  }

  /** Edits what's typed after the prompt into `command`. */
  function retype(ed: EditPlan, command: string) {
    const row = ed.rows.at(-1)!;
    const startCol = row.id === inputStart.rowId ? inputStart.col : 0;
    const base = rowsText(ed.rows).length - row.chars.length + startCol;
    const hunks = diffCode(lineText(row).slice(startCol), command).map((hunk) => ({
      ...hunk,
      start: hunk.start + base,
      newStart: hunk.newStart + base,
    }));
    ed.type(hunks, colorsAfter(ed.rows, hunks));
  }

  function printOutput(ed: EditPlan, output: Output | undefined, o: TerminalOptions) {
    const state: AnsiState = { color: null, isDim: false };
    for (const step of stepsOf(output)) {
      if (typeof step === "object" && "wait" in step) {
        ed.wait(step.wait);
      } else if (typeof step === "object" && "input" in step) {
        typeAtEnd(ed, step.input + "\n");
      } else {
        ed.print(printed(step, state), o.msPerLine);
      }
    }
  }

  /** Shows the prompt at the start of a new line. */
  function showPrompt(ed: EditPlan) {
    if (prompt === null) return;
    const lines: StyledChar[][] = ed.rows.at(-1)!.chars.length > 0 ? [[], []] : [[]];
    lines[lines.length - 1] = promptChars();
    ed.print(lines, 0);
    inputStart = { rowId: ed.rows.at(-1)!.id, col: ed.rows.at(-1)!.chars.length };
  }

  /** Presses Enter, prints output, and shows the prompt. */
  function pressEnter(ed: EditPlan, output: Output | undefined, o: TerminalOptions) {
    const row = ed.rows.at(-1)!;
    lastCommand = row.id === inputStart.rowId ? { ...inputStart } : { rowId: row.id, col: 0 };
    typeAtEnd(ed, "\n");
    if (stepsOf(output).length > 0) {
      ed.wait(o.delay);
      printOutput(ed, output, o);
    }
    if (o.prompt !== undefined) prompt = o.prompt;
    if (prompt !== null && o.showPrompt) {
      ed.wait(o.delay / 2);
      showPrompt(ed);
    }
  }

  const animate = (
    options: Partial<TerminalOptions>,
    build: (ed: EditPlan, o: TerminalOptions) => void,
  ) => {
    const o = { ...defaults, ...options };
    return view.edit(o, (ed) => build(ed, o));
  };

  return {
    group: view.group,
    get text() {
      return view.text;
    },
    get input() {
      return inputOf(view.rows);
    },
    find: view.find,
    run: (command, output, options = {}) =>
      animate(options, (ed, o) => {
        typeAtEnd(ed, command);
        ed.wait(o.delay);
        pressEnter(ed, output, o);
      }),
    type: (typed, options = {}) => animate(options, (ed) => typeAtEnd(ed, typed)),
    enter: (output, options = {}) => animate(options, (ed, o) => pressEnter(ed, output, o)),
    edit: (command, options = {}) => animate(options, (ed) => retype(ed, command)),
    rerun: (command, output, options = {}) =>
      animate(options, (ed, o) => {
        const last = lastCommand;
        const index = last === null ? -1 : ed.rows.findIndex((r) => r.id === last.rowId);
        if (last === null || index < 0) {
          throw new Error("There's no command to run again. Use run() first.");
        }
        const kept = ed.rows.slice(0, index + 1);
        if (kept.length < ed.rows.length) {
          ed.transition(kept, new Set(), o.clearDuration, true);
          ed.wait(o.delay);
        }
        inputStart = last;
        retype(ed, command);
        ed.wait(o.delay);
        pressEnter(ed, output, o);
      }),
    print: (output, options = {}) => animate(options, (ed, o) => printOutput(ed, output, o)),
    clear: (options = {}) =>
      animate(options, (ed, o) => {
        if (ed.rows.length > 1) ed.transition([ed.rows.at(-1)!], new Set(), o.clearDuration, true);
        lastCommand = null;
      }),
    focus: view.focus,
    addFocus: view.addFocus,
    unfocus: view.unfocus,
    showCaret: (options) => view.showCaret({ endOfLine: view.rows.length }, options),
    hideCaret: view.hideCaret,
    scroll: view.scroll,
    resize: view.resize,
  };
}
