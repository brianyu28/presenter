import { type Color } from "presenter";

import { splitChars } from "./document";

/**
 * One character of code and how it's drawn. Never a newline. The second half of a character that's
 * two UTF-16 code units, like an emoji, is an empty string, so that columns match offsets in the text.
 */
export interface StyledChar {
  readonly char: string;
  readonly color: Color;
  /** Its TextMate scopes, outermost first. Only set when a theme's `recolor` needs them. */
  readonly scopes?: readonly string[];
}

/** Code that's already colored: its lines, each a list of characters. */
export type StyledLines = readonly (readonly StyledChar[])[];

/** The colors of an editor around its code. */
export interface EditorColors {
  readonly background: Color;
  /** Plain text, and tokens with no color of their own. */
  readonly foreground: Color;
  readonly lineNumber: Color;
  readonly caret: Color;
  /** The focus highlight. */
  readonly selection: Color;
  /** A window's title bar, and its title. */
  readonly titleBar: Color;
  readonly title: Color;
}

/** The colors of code and its editor. `codeTheme()` makes one from a Shiki or VS Code theme. */
export interface CodeTheme {
  readonly name: string;
  readonly editor: EditorColors;
  /** The Shiki theme that colors its tokens, which `codeTheme()` sets. Defaults to GitHub Dark. */
  readonly tokenTheme?: string;
  /** Colors for some of the code, applied in order after highlighting, so later ones win. */
  readonly recolor?: readonly Recolor[];
}

/**
 * A color for every whole `word`, everything in a `scope`, or only that word inside that scope.
 * A scope like `string` also matches `string.quoted.python` and anything nested inside a string;
 * `codeTokens()` lists the scopes of some code.
 */
export type Recolor =
  | { readonly word: string; readonly scope?: string; readonly color: Color }
  | { readonly scope: string; readonly color: Color };

/** A way to color code, like a language from `codeLanguage()`. */
export interface CodeLanguage {
  readonly name: string;
  /** The code's lines, each a list of its characters, in the colors `theme` gives them. */
  highlight(code: string, theme: CodeTheme): StyledChar[][];
}

/** Splits code into lines of characters, colored by its language if it has one, and its theme. */
export function highlightCode(
  code: string,
  language: CodeLanguage | null,
  theme: CodeTheme,
): StyledChar[][] {
  const color = theme.editor.foreground;
  const lines =
    language !== null
      ? language.highlight(code, theme)
      : code.split("\n").map((line) => splitChars(line).map((char) => ({ char, color })));
  const rules = theme.recolor ?? [];
  return rules.length === 0 ? lines : lines.map((line) => recolorLine(line, rules));
}

/** Whether a character is in `scope` or a scope under it, like `string.quoted` under `string`. */
const isInScope = (c: StyledChar, scope: string | undefined) =>
  scope === undefined || (c.scopes ?? []).some((s) => s === scope || s.startsWith(scope + "."));

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A pattern for a word that isn't part of a longer one, like "fib" in "fib(n)" but not "fibs". */
function wordPattern(word: string): RegExp {
  const before = /^\w/.test(word) ? "(?<!\\w)" : "";
  const after = /\w$/.test(word) ? "(?!\\w)" : "";
  return new RegExp(before + escapeRegExp(word) + after, "g");
}

function recolorLine(line: readonly StyledChar[], rules: readonly Recolor[]): StyledChar[] {
  const chars = line.map(({ char, color }) => ({ char, color }));
  // Maps each character's offset in `text` to its index, since some characters are 2 code units
  const indexAt = new Map<number, number>();
  let text = "";
  line.forEach((c, i) => {
    indexAt.set(text.length, i);
    text += c.char;
  });
  indexAt.set(text.length, line.length);
  for (const rule of rules) {
    if (!("word" in rule)) {
      line.forEach((c, i) => {
        if (isInScope(c, rule.scope)) chars[i] = { char: c.char, color: rule.color };
      });
      continue;
    }
    for (const match of text.matchAll(wordPattern(rule.word))) {
      const start = indexAt.get(match.index)!;
      const end = indexAt.get(match.index + match[0].length)!;
      const span = line.slice(start, end);
      if (span.every((c) => isInScope(c, rule.scope))) {
        span.forEach((c, k) => (chars[start + k] = { char: c.char, color: rule.color }));
      }
    }
  }
  return chars;
}
