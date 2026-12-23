import { findText, findTextMatches, type TextRange } from "presenter";

export type { TextRange };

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
    const after = findTextMatches(code, pattern, { start: from.end, end: within.end });
    const to =
      after[0] ?? findTextMatches(code, pattern, { start: from.start, end: within.end })[0];
    if (to === undefined) {
      throw new Error(
        `Couldn't find ${JSON.stringify(String(pattern))} after ${JSON.stringify(code.slice(from.start, from.end))}.`,
      );
    }
    return { start: from.start, end: to.end };
  }

  const scope = target.in === undefined ? within : findInCode(code, target.in, within);
  const { text, nth } = target;
  return findText(code, nth === undefined ? { text } : { text, nth }, scope);
}
