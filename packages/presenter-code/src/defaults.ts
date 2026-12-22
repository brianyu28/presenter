/** The fonts and colors `Code` and `Terminal` use, unless they're given others. */
import { Color } from "presenter";

import { type CodeTheme } from "./highlight";
import { type TerminalTheme } from "./terminal/colors";

/** A monospace font that comes with macOS, Windows, or Linux. */
export const DEFAULT_FONT_FAMILY = "Menlo, Consolas, 'DejaVu Sans Mono', 'Courier New', monospace";
export const DEFAULT_TITLE_FONT_FAMILY = "sans-serif";

/** Colors around code and in terminals, from GitHub Dark. */
const colors = {
  background: Color("#24292e"),
  selection: Color("#284566"),
  titleBar: Color("#31363b"),
  title: Color("#acb0b4"),
};

/** GitHub Dark. Its token colors are in "./shiki.ts", for code that has a language. */
export const DEFAULT_CODE_THEME: CodeTheme = {
  name: "default",
  editor: {
    ...colors,
    foreground: Color("#e1e4e8"),
    lineNumber: Color("#6a737d"),
    caret: Color("#c8e1ff"),
  },
};

/** GitHub Dark's terminal. */
export const DEFAULT_TERMINAL_THEME: TerminalTheme = {
  ...colors,
  foreground: Color("#d1d5da"),
  caret: Color("#959da5"),
  colors: {
    black: Color("#586069"),
    red: Color("#ea4a5a"),
    green: Color("#34d058"),
    yellow: Color("#ffea7f"),
    blue: Color("#2188ff"),
    magenta: Color("#b392f0"),
    cyan: Color("#39c5cf"),
    white: Color("#d1d5da"),
    gray: Color("#959da5"),
    brightRed: Color("#f97583"),
    brightGreen: Color("#85e89d"),
    brightYellow: Color("#ffea7f"),
    brightBlue: Color("#79b8ff"),
    brightMagenta: Color("#b392f0"),
    brightCyan: Color("#56d4dd"),
    brightWhite: Color("#fafbfc"),
  },
};
