/**
 * Highlighting with Shiki, using VS Code's grammars and themes. Only this file imports Shiki, and
 * only the grammars and themes passed to it end up in the bundle.
 *
 * ```ts
 * import pythonGrammar from "shiki/langs/python.mjs";
 * import { codeLanguage } from "presenter-code/shiki";
 *
 * export const python = codeLanguage(pythonGrammar);
 * ```
 */
import { Color } from "presenter";
import {
  createHighlighterCoreSync,
  type HighlighterCore,
  type LanguageRegistration,
  type ThemeRegistration,
  type ThemeRegistrationResolved,
} from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import githubDark from "shiki/themes/github-dark.mjs";

import { DEFAULT_CODE_THEME } from "./defaults";
import { splitChars } from "./document";
import {
  type CodeLanguage,
  type CodeTheme,
  type EditorColors,
  highlightCode,
  type Recolor,
  type StyledChar,
} from "./highlight";

const hex = (c: Color) =>
  "#" + [c.red, c.green, c.blue].map((n) => n.toString(16).padStart(2, "0")).join("");

/** Token colors for code whose theme isn't one of Shiki's, under a name of their own. */
const defaultTokens: ThemeRegistration = { ...githubDark, name: "presenter-code-default" };

let highlighter: HighlighterCore | null = null;

/** Highlighting runs synchronously, so slides can highlight code while they're being defined. */
function getHighlighter(): HighlighterCore {
  highlighter ??= createHighlighterCoreSync({
    themes: [defaultTokens],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  return highlighter;
}

const tokenThemeOf = (theme: CodeTheme) => theme.tokenTheme ?? defaultTokens.name!;

/** Makes a token's color, which is the editor's for one that the theme has no color for. */
function tokenColors(theme: CodeTheme) {
  const plain = getHighlighter().getTheme(tokenThemeOf(theme)).fg.toLowerCase();
  return (color: string | undefined): Color =>
    color === undefined || color.toLowerCase() === plain ? theme.editor.foreground : Color(color);
}

/** Each language's grammar, for `codeTokens()`. */
const grammars = new WeakMap<CodeLanguage, LanguageRegistration[]>();

/** Each line's pieces with their scopes, outermost first. */
function scopedLines(code: string, name: string, tokenTheme: string) {
  return getHighlighter()
    .codeToTokensBase(code, { lang: name, theme: tokenTheme, includeExplanation: true })
    .map((line) =>
      line.flatMap((token) =>
        (token.explanation ?? []).map((part) => ({
          text: part.content,
          color: token.color,
          scopes: part.scopes.map((scope) => scope.scopeName),
        })),
      ),
    );
}

/**
 * A language from its grammar, imported from "shiki/langs/", like
 * `codeLanguage(pythonGrammar)`. A TextMate grammar of your own works too, as a list of Shiki's
 * `LanguageRegistration`s.
 */
export function codeLanguage(grammar: LanguageRegistration[]): CodeLanguage {
  // A grammar lists the languages it embeds first, and its own last
  const name = grammar.at(-1)?.name;
  if (name === undefined) throw new Error("That language has no grammar in it.");
  const language: CodeLanguage = {
    name,
    highlight(code, theme) {
      const h = getHighlighter();
      if (!h.getLoadedLanguages().includes(name)) h.loadLanguageSync(grammar);
      const tokenTheme = tokenThemeOf(theme);
      const colorOf = tokenColors(theme);
      // Scopes take longer to work out, so only when a rule needs them
      if (theme.recolor?.some((rule) => rule.scope !== undefined)) {
        return scopedLines(code, name, tokenTheme).map((line) =>
          line.flatMap(({ text, color, scopes }): StyledChar[] =>
            splitChars(text).map((char) => ({ char, color: colorOf(color), scopes })),
          ),
        );
      }
      return h.codeToTokensBase(code, { lang: name, theme: tokenTheme }).map((line) =>
        line.flatMap((token) => {
          const color = colorOf(token.color);
          return splitChars(token.content).map((char) => ({ char, color }));
        }),
      );
    },
  };
  grammars.set(language, grammar);
  return language;
}

/**
 * The pieces of some code, with the scopes the language gives them, for finding the scope to
 * recolor. Try `console.table(codeTokens(source, python))`.
 */
export function codeTokens(
  code: string,
  language: CodeLanguage,
  theme: CodeTheme = DEFAULT_CODE_THEME,
): { line: number; text: string; scope: string; scopes: string; color: string }[] {
  if (!grammars.has(language))
    throw new Error("codeTokens() needs a language from codeLanguage().");
  // Highlight first, to load the grammar and get each character's final color
  const colors = highlightCode(code, language, theme);
  return scopedLines(code, language.name, tokenThemeOf(theme)).flatMap((pieces, line) => {
    let col = 0;
    return pieces.flatMap(({ text, scopes }) => {
      const color = colors[line]![col]?.color;
      col += text.length;
      if (text.trim() === "") return [];
      return [
        {
          line: line + 1,
          text,
          scope: scopes.at(-1)!,
          scopes: scopes.join(" "),
          color: color === undefined ? "" : hex(color),
        },
      ];
    });
  });
}

export interface CodeThemeOptions {
  /** Colors for words and scopes, applied in order. */
  readonly recolor?: readonly Recolor[];
  /** Changes to the colors around the code, and of plain text. */
  readonly editor?: Partial<EditorColors>;
}

/**
 * A theme from "shiki/themes/", or a VS Code theme's JSON with a `name`. With only options, it
 * changes the default theme.
 */
export function codeTheme(options: CodeThemeOptions): CodeTheme;
export function codeTheme(theme: ThemeRegistration, options?: CodeThemeOptions): CodeTheme;
export function codeTheme(
  themeOrOptions: ThemeRegistration | CodeThemeOptions,
  options: CodeThemeOptions = {},
): CodeTheme {
  const change = (base: CodeTheme, { editor, ...rest }: CodeThemeOptions): CodeTheme => ({
    ...base,
    ...rest,
    editor: { ...base.editor, ...editor },
  });
  if (!("name" in themeOrOptions)) {
    return change(DEFAULT_CODE_THEME, themeOrOptions as CodeThemeOptions);
  }
  const theme = themeOrOptions as ThemeRegistration;
  if (theme.name === undefined) throw new Error("A code theme needs a name.");
  const h = getHighlighter();
  if (!h.getLoadedThemes().includes(theme.name)) h.loadThemeSync(theme);
  const editor = editorColors(h.getTheme(theme.name));
  return change({ name: theme.name, editor, tokenTheme: theme.name }, options);
}

/** A color from "#rgb", "#rrggbb", or "#rrggbbaa", laid over `under` if it's see-through. */
function hexColor(hex: string | undefined, under: Color | null): Color | null {
  const match = hex?.match(/^#([0-9a-f]{3,8})$/i)?.[1];
  if (match === undefined) return null;
  const digits = match.length <= 4 ? [...match].map((d) => d + d).join("") : match.padEnd(6, "0");
  const [r, g, b, a = 255] = digits.match(/../g)!.map((d) => parseInt(d, 16));
  const alpha = a / 255;
  if (alpha >= 1 || under === null) return Color(r!, g!, b!);
  const mix = (x: number, y: number) => Math.round(x * alpha + y * (1 - alpha));
  return Color(mix(r!, under.red), mix(g!, under.green), mix(b!, under.blue));
}

/** An editor's colors from a VS Code theme, filling in any it lacks. */
function editorColors(t: ThemeRegistrationResolved): EditorColors {
  const colors = t.colors ?? {};
  const background =
    hexColor(colors["editor.background"] ?? t.bg, null) ?? DEFAULT_CODE_THEME.editor.background;
  const foreground =
    hexColor(colors["editor.foreground"] ?? t.fg, null) ?? DEFAULT_CODE_THEME.editor.foreground;
  const mix = (a: Color, b: Color, p: number) =>
    Color(
      Math.round(a.red * (1 - p) + b.red * p),
      Math.round(a.green * (1 - p) + b.green * p),
      Math.round(a.blue * (1 - p) + b.blue * p),
    );
  const dimmed = mix(background, foreground, 0.5);
  // Shade a title bar that matches the background, so the window has a visible top
  const bar = hexColor(colors["titleBar.activeBackground"], background);
  const isSameAsBackground =
    bar === null ||
    Math.abs(bar.red - background.red) +
      Math.abs(bar.green - background.green) +
      Math.abs(bar.blue - background.blue) <
      12;
  const titleBar = isSameAsBackground ? mix(background, foreground, 0.07) : bar;
  const titleText = hexColor(colors["titleBar.activeForeground"], titleBar) ?? foreground;
  return {
    titleBar,
    title: mix(titleBar, titleText, 0.7),
    background,
    foreground,
    lineNumber: hexColor(colors["editorLineNumber.foreground"], background) ?? dimmed,
    caret: hexColor(colors["editorCursor.foreground"], background) ?? foreground,
    selection: hexColor(colors["editor.selectionBackground"], background) ?? dimmed,
  };
}
