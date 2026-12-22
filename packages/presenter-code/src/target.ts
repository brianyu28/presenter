/** A span of code, as offsets into its text, which counts each newline as one character. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Some code to focus on or edit, found by what it says rather than where it is.
 *
 * - `"steps"`: the one place this text appears, not counting inside other words like "steps_taken".
 *   If it appears more than once, the error says where.
 * - `/print\(.*\)/`: the one match of a regular expression.
 * - `{ text: "steps", nth: 2 }`: the second time it appears, counting from 1.
 * - `{ text: "steps", in: { line: 4 } }`: where it appears within other code.
 * - `{ line: 3 }` and `{ lines: [3, 5] }`: whole lines, counting from 1, without their indentation.
 * - `{ from: "def", to: ":" }`: from where one thing starts to where the next thing ends.
 */
export type CodeTarget =
  | string
  | RegExp
  | {
      readonly text: string | RegExp;
      readonly nth?: number;
      readonly in?: CodeTarget;
    }
  | { readonly line: number }
  | { readonly lines: readonly [number, number] }
  | { readonly from: CodeTarget; readonly to: CodeTarget };

/** Offsets of whole lines, counting from 1, through the end of the last one's text. */
export function findLinesInCode(code: string, first: number, last: number): TextRange {
  const lines = code.split("\n");
  if (first < 1 || last > lines.length || last < first) {
    throw new Error(
      `Code has lines 1 to ${lines.length}, so it doesn't have lines ${first} to ${last}.`,
    );
  }
  const offsetOf = (line: number) =>
    lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0);
  return { start: offsetOf(first), end: offsetOf(last) + lines[last - 1]!.length };
}

function lineOf(code: string, offset: number): number {
  return code.slice(0, offset).split("\n").length;
}

function matchesIn(code: string, pattern: string | RegExp, within: TextRange): TextRange[] {
  const region = code.slice(within.start, within.end);
  const matches: TextRange[] = [];
  if (typeof pattern === "string") {
    // Whole-word search: "if" doesn't match inside "elif", or "step" in "steps"
    const isWord = (char: string | undefined) => char !== undefined && /\w/.test(char);
    for (let i = region.indexOf(pattern); i >= 0; i = region.indexOf(pattern, i + 1)) {
      const start = within.start + i;
      const end = start + pattern.length;
      if (isWord(pattern[0]) && isWord(code[start - 1])) continue;
      if (isWord(pattern.at(-1)) && isWord(code[end])) continue;
      matches.push({ start, end });
    }
  } else {
    const flags = pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g";
    for (const match of region.matchAll(new RegExp(pattern.source, flags))) {
      if (match[0].length > 0) {
        matches.push({
          start: within.start + match.index,
          end: within.start + match.index + match[0].length,
        });
      }
    }
  }
  return matches;
}

function describe(pattern: string | RegExp): string {
  return typeof pattern === "string" ? JSON.stringify(pattern) : String(pattern);
}

/** The one span of code that `target` finds, or an error saying why there isn't one. */
export function findInCode(
  code: string,
  target: CodeTarget,
  within: TextRange = { start: 0, end: code.length },
): TextRange {
  if (typeof target === "string" || target instanceof RegExp) {
    return findInCode(code, { text: target }, within);
  }

  if ("line" in target || "lines" in target) {
    const [first, last] = "line" in target ? [target.line, target.line] : target.lines;
    const range = findLinesInCode(code, first, last);
    // Leave out leading indentation and trailing spaces
    const text = code.slice(range.start, range.end);
    const start = range.start + (text.length - text.trimStart().length);
    const end = range.start + text.trimEnd().length;
    return end > start ? { start, end } : range;
  }

  if ("from" in target) {
    const from = findInCode(code, target.from, within);
    // The end is the first match of `to` after the start
    const pattern = typeof target.to === "string" || target.to instanceof RegExp ? target.to : null;
    if (pattern === null) {
      const to = findInCode(code, target.to, within);
      return { start: from.start, end: Math.max(from.end, to.end) };
    }
    const after = matchesIn(code, pattern, { start: from.end, end: within.end });
    const to = after[0] ?? matchesIn(code, pattern, { start: from.start, end: within.end })[0];
    if (to === undefined) {
      throw new Error(
        `Couldn't find ${describe(pattern)} after ${describe(code.slice(from.start, from.end))}.`,
      );
    }
    return { start: from.start, end: to.end };
  }

  const scope = target.in === undefined ? within : findInCode(code, target.in, within);
  const matches = matchesIn(code, target.text, scope);
  if (matches.length === 0) {
    throw new Error(`Couldn't find ${describe(target.text)} in the code:\n${code}`);
  }
  if (target.nth !== undefined) {
    const match = matches[target.nth - 1];
    if (match === undefined) {
      throw new Error(
        `${describe(target.text)} appears ${matches.length} times, so there's no number ${target.nth}.`,
      );
    }
    return match;
  }
  if (matches.length > 1) {
    const lines = matches.map((m) => lineOf(code, m.start)).join(", ");
    throw new Error(
      `${describe(target.text)} appears ${matches.length} times, on lines ${lines}. ` +
        `Use { text: ${describe(target.text)}, nth: 2 }, { text: ${describe(target.text)}, in: { line: ${lineOf(code, matches[1]!.start)} } }, or longer text.`,
    );
  }
  return matches[0]!;
}
