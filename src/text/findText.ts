/** Part of some text, as offsets into it. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/**
 * A phrase in some text.
 *
 * - `"key"`: the one place that this appears as a whole word, or words.
 * - `/golden \w+/`: the one match of a regular expression.
 * - `{ text: "key", nth: 2 }`: the second time that it appears, counting from 1.
 * - `{ text: "key", in: "golden key" }`: where it appears within another phrase.
 */
export type TextTarget =
  | string
  | RegExp
  | {
      readonly text: string | RegExp;
      readonly nth?: number;
      readonly in?: TextTarget;
    };

/** Two characters of the same word, in a language that puts spaces between them. */
const IN_WORD =
  /^(?:(?![\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}])[\p{L}\p{N}_]){2}$/u;

/** Returns every place that text appears as whole words, or that a regular expression matches. */
export function findTextMatches(
  text: string,
  pattern: string | RegExp,
  within: TextRange = { start: 0, end: text.length },
): TextRange[] {
  const searched = text.slice(0, within.end);
  if (typeof pattern !== "string") {
    const regex = new RegExp(pattern.source, pattern.flags.replace("g", "") + "g");
    return Array.from(searched.slice(within.start).matchAll(regex))
      .map(({ 0: { length }, index }) => ({
        start: within.start + index,
        end: within.start + index + length,
      }))
      .filter(({ start, end }) => end > start);
  }

  // "key" doesn't match inside "monkey"
  const isInWord = (offset: number) => IN_WORD.test(text.slice(offset - 1, offset + 1));
  const matches: TextRange[] = [];
  let start = pattern === "" ? -1 : searched.indexOf(pattern, within.start);
  while (start !== -1) {
    const end = start + pattern.length;
    if (!isInWord(start) && !isInWord(end)) {
      matches.push({ start, end });
    }
    start = searched.indexOf(pattern, start + 1);
  }
  return matches;
}

/** Returns where a phrase is in some text. Throws an error if it isn't there, or isn't clear. */
export function findText(text: string, target: TextTarget, within?: TextRange): TextRange {
  if (typeof target === "string" || target instanceof RegExp) {
    return findText(text, { text: target }, within);
  }
  const scope = target.in === undefined ? within : findText(text, target.in, within);
  const matches = findTextMatches(text, target.text, scope);
  const match = matches[(target.nth ?? 1) - 1];
  const name = typeof target.text === "string" ? JSON.stringify(target.text) : String(target.text);
  if (matches.length === 0) {
    throw new Error(`Couldn't find ${name} in:\n${text}`);
  }
  if (match === undefined) {
    throw new Error(`${name} appears ${matches.length} times, so there's no number ${target.nth}.`);
  }
  if (target.nth === undefined && matches.length > 1) {
    const lines = matches.map(({ start }) => text.slice(0, start).split("\n").length);
    const where = text.includes("\n") ? `, on lines ${lines.join(", ")}` : "";
    throw new Error(
      `${name} appears ${matches.length} times${where}. Say which with ` +
        `{ text: ${name}, nth: 2 }, { text: ${name}, in: … }, or longer text.`,
    );
  }
  return match;
}
