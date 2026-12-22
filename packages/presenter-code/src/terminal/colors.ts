import { type Color } from "presenter";

import { type StyledChar } from "../highlight";
import { type AnsiState, parseAnsi } from "./ansi";

const NORMAL_COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

const BRIGHT_COLORS = [
  "gray",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

/** The 16 ANSI colors, in order. Bright black is `gray`. */
const ANSI_COLORS = [...NORMAL_COLORS, ...BRIGHT_COLORS];

/** Colors a terminal has names for, which output can use. */
export type TerminalColorName = (typeof ANSI_COLORS)[number];

/** The colors of a terminal. */
export interface TerminalTheme {
  readonly background: Color;
  /** Output that isn't given another color. */
  readonly foreground: Color;
  readonly caret: Color;
  /** The focus highlight. */
  readonly selection: Color;
  /** A window's title bar, and its title. */
  readonly titleBar: Color;
  readonly title: Color;
  /** Colors for output to use by name, like "green", or by their ANSI escape codes. */
  readonly colors: Readonly<Record<TerminalColorName, Color>>;
}

/** Any color, or one of the terminal's named colors, like "green". */
export type TerminalColor = Color | TerminalColorName;

/** Text in one color. With no color, it's the terminal's color for what it's part of. */
export interface Span {
  readonly text: string;
  readonly color?: TerminalColor;
}

/** A line of text: plain, in one color, or in pieces of different colors. */
export type TerminalLine = string | Span | readonly (string | Span)[];

/** Turns lines and colors into characters, for one terminal's colors. */
export function createColorizer(names: Record<TerminalColorName, Color>) {
  const palette = ANSI_COLORS.map((name) => names[name]);

  const resolve = (color: TerminalColor): Color =>
    typeof color === "string" ? names[color] : color;

  /** A line's characters, split at any newlines. The first continues the caret's line. */
  function charsOf(line: TerminalLine, color: Color, state?: AnsiState): StyledChar[][] {
    const spans = typeof line === "string" || !Array.isArray(line) ? [line as string | Span] : line;
    const lines: StyledChar[][] = [[]];
    for (const span of spans) {
      // Only plain strings share the ANSI state; a span starts fresh in its own color
      const parsed =
        typeof span === "string"
          ? parseAnsi(span, color, palette, state)
          : parseAnsi(span.text, span.color === undefined ? color : resolve(span.color), palette);
      lines[lines.length - 1]!.push(...parsed[0]!);
      lines.push(...parsed.slice(1));
    }
    return lines;
  }

  return { resolve, charsOf };
}
