/**
 * Turns two versions of code into edits a person might type: replacing runs of whole tokens, and
 * adding lines by pressing Enter at the end of the line above.
 */

/** Delete `deleteCount` characters at `start` of the old text, then insert `insert` there. */
export interface Hunk {
  readonly start: number;
  readonly deleteCount: number;
  readonly insert: string;
  /** Where `insert` begins in the new text, so its characters can take their new styles. */
  readonly newStart: number;
}

/** Index pairs of equal items, in increasing order of both. */
function lcs<T>(
  a: readonly T[],
  b: readonly T[],
  equal: (x: T, y: T) => boolean,
): [number, number][] {
  return heaviestCommonSubsequence(a, b, (x, y) => (equal(x, y) ? 1 : 0));
}

/**
 * Index pairs of matching items, in increasing order of both, with the most total weight. A weight
 * of 0 means no match.
 */
function heaviestCommonSubsequence<T>(
  a: readonly T[],
  b: readonly T[],
  weight: (x: T, y: T) => number,
): [number, number][] {
  const n = a.length;
  const m = b.length;
  // Most weight of a common subsequence of a[i:] and b[j:]
  const table = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const w = weight(a[i]!, b[j]!);
      table[i]![j] = Math.max(
        w > 0 ? table[i + 1]![j + 1]! + w : 0,
        table[i + 1]![j]!,
        table[i]![j + 1]!,
      );
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const w = weight(a[i]!, b[j]!);
    if (w > 0 && table[i]![j] === table[i + 1]![j + 1]! + w) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/**
 * Newlines, runs of spaces, words, and any other single character, like punctuation or a
 * non-breaking space. Every character is in a token, so that tokens' places in the text add up.
 */
const TOKEN_PATTERN = /\n|[ \t]+|\w+|[^\w \t\n]/gu;

function tokenize(text: string): string[] {
  return text.match(TOKEN_PATTERN) ?? [];
}

/** Token-level hunks between two short pieces of text. */
function diffTokens(oldText: string, newText: string): Hunk[] {
  const a = tokenize(oldText);
  const b = tokenize(newText);
  const pairs = lcs(a, b, (x, y) => x === y);
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  let oldPos = 0;
  let newPos = 0;
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    const deleted = a.slice(i, pi).join("");
    const inserted = b.slice(j, pj).join("");
    if (deleted.length > 0 || inserted.length > 0) {
      hunks.push({
        start: oldPos,
        deleteCount: deleted.length,
        insert: inserted,
        newStart: newPos,
      });
    }
    oldPos += deleted.length + (a[pi]?.length ?? 0);
    newPos += inserted.length + (b[pj]?.length ?? 0);
    i = pi + 1;
    j = pj + 1;
  }
  return hunks;
}

/**
 * Slides a multi-line insertion or deletion along equal text so it starts with a newline: Enter at
 * the end of the line above, rather than typing in front of the next line.
 */
function slideHunk(hunk: Hunk, oldText: string, limit: number): Hunk {
  const isInsert = hunk.deleteCount === 0;
  const isDelete = hunk.insert.length === 0;
  if (isInsert === isDelete) {
    return hunk;
  }
  const block = isInsert ? hunk.insert : oldText.slice(hunk.start, hunk.start + hunk.deleteCount);
  if (!block.includes("\n") || block.startsWith("\n")) {
    return hunk;
  }
  // Slide left while the character before matches the block's last one
  let start = hunk.start;
  let newStart = hunk.newStart;
  let text = block;
  while (start > limit && oldText[start - 1] === text.at(-1)) {
    text = text.at(-1)! + text.slice(0, -1);
    start--;
    newStart--;
    if (text.startsWith("\n")) {
      return isInsert
        ? { start, deleteCount: 0, insert: text, newStart }
        : { start, deleteCount: text.length, insert: "", newStart };
    }
  }
  return hunk;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      starts.push(i + 1);
    }
  }
  return starts;
}

/** Hunks that turn `oldText` into `newText`, matching whole lines first. */
export function diffCode(oldText: string, newText: string): Hunk[] {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const oldStarts = lineStarts(oldText);
  const newStarts = lineStarts(newText);
  const matches = lcs(oldLines, newLines, (x, y) => x === y && x.trim() !== "");

  const hunks: Hunk[] = [];
  // Diff each gap between matched lines, newlines around it included
  let oldFrom = 0;
  let newFrom = 0;
  const anchors: [number, number][] = [...matches, [oldLines.length, newLines.length]];
  for (const [oi, ni] of anchors) {
    const oldTo = oi < oldLines.length ? oldStarts[oi]! : oldText.length;
    const newTo = ni < newLines.length ? newStarts[ni]! : newText.length;
    for (const hunk of diffTokens(oldText.slice(oldFrom, oldTo), newText.slice(newFrom, newTo))) {
      // Don't slide into the hunk before
      const previous = hunks.at(-1);
      const limit = previous === undefined ? 0 : previous.start + previous.deleteCount;
      hunks.push(
        slideHunk(
          { ...hunk, start: hunk.start + oldFrom, newStart: hunk.newStart + newFrom },
          oldText,
          limit,
        ),
      );
    }
    if (oi < oldLines.length) {
      oldFrom = oldStarts[oi]! + oldLines[oi]!.length;
      newFrom = newStarts[ni]! + newLines[ni]!.length;
    }
  }
  return hunks;
}

export interface LineMovePlan {
  /** Old line numbers, from 0, in the order they'll be in once moved. */
  readonly order: readonly number[];
  /** For each old line, its new indentation, or null if it stays the same. */
  readonly indents: readonly (string | null)[];
  /** Old lines that moved to a different place, rather than only shifting along with others. */
  readonly moved: readonly number[];
}

const indentOf = (line: string) => line.slice(0, line.length - line.trimStart().length);

/**
 * Lines that moved or changed indentation, comparing lines without their indentation. Returns null
 * if no line moved or reindented.
 */
export function planLineMoves(oldText: string, newText: string): LineMovePlan | null {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const key = (line: string) => line.trim();
  // Weigh lines that keep their indentation more, so code moving into or out of a block is what
  // moves, not the code around it
  const matches = heaviestCommonSubsequence(oldLines, newLines, (x, y) =>
    key(x) !== key(y) || key(x) === "" ? 0 : x === y ? 3 : 1,
  );
  const oldMatched = new Map(matches);
  const newMatched = new Set(matches.map(([, n]) => n));

  // An unmatched line equal to an unmatched new line has moved, if it's too long to be chance
  const isSubstantial = (line: string) => (line.match(/\w/g) ?? []).length >= 3;
  const moved = new Map<number, number>();
  const usedNew = new Set<number>();
  oldLines.forEach((line, o) => {
    if (oldMatched.has(o) || !isSubstantial(line)) {
      return;
    }
    const n = newLines.findIndex(
      (other, i) => key(other) === key(line) && !newMatched.has(i) && !usedNew.has(i),
    );
    if (n >= 0) {
      moved.set(o, n);
      usedNew.add(n);
    }
  });
  // Matching neighbors of a moved line, like closing braces and blank lines, move with it
  for (const [o, n] of [...moved]) {
    for (const step of [-1, 1]) {
      let oo = o + step;
      let nn = n + step;
      while (
        oo >= 0 &&
        nn >= 0 &&
        oo < oldLines.length &&
        nn < newLines.length &&
        !oldMatched.has(oo) &&
        !moved.has(oo) &&
        !newMatched.has(nn) &&
        !usedNew.has(nn) &&
        key(oldLines[oo]!) === key(newLines[nn]!)
      ) {
        moved.set(oo, nn);
        usedNew.add(nn);
        oo += step;
        nn += step;
      }
    }
  }

  const indents = oldLines.map((line, o) => {
    const n = oldMatched.get(o) ?? moved.get(o);
    if (n === undefined || line.trim() === "") return null;
    const indent = indentOf(newLines[n]!);
    return indent === indentOf(line) ? null : indent;
  });

  // Matched and moved lines go in the new order. Other lines stay after the line before them, or
  // before the line after them if the line before moved.
  const newToOld = new Map<number, number>();
  oldMatched.forEach((n, o) => newToOld.set(n, o));
  moved.forEach((n, o) => newToOld.set(n, o));
  const order: number[] = [];
  newLines.forEach((_, n) => {
    const o = newToOld.get(n);
    if (o !== undefined) {
      order.push(o);
    }
  });
  oldLines.forEach((_, o) => {
    if (oldMatched.has(o) || moved.has(o)) {
      return;
    }
    if (o > 0 && moved.has(o - 1) && oldMatched.has(o + 1)) {
      order.splice(order.indexOf(o + 1), 0, o);
    } else {
      order.splice(order.indexOf(o - 1) + 1, 0, o);
    }
  });

  const isSameOrder = order.every((o, i) => o === i);
  if (isSameOrder && indents.every((indent) => indent === null)) {
    return null;
  }
  return { order, indents, moved: isSameOrder ? [] : [...moved.keys()] };
}

/** Text that moves from one place to another within lines, like a word or an expression. */
export interface InlineMove {
  /** Where the moving text is in the old code. */
  readonly start: number;
  readonly end: number;
  /** Where it goes, as an offset in the old code that it's inserted before. */
  readonly destination: number;
}

interface Token {
  readonly text: string;
  readonly offset: number;
}

function tokensWithOffsets(text: string, start: number, end: number): Token[] {
  const tokens: Token[] = [];
  for (const match of text.slice(start, end).matchAll(TOKEN_PATTERN)) {
    tokens.push({ text: match[0], offset: start + match.index });
  }
  return tokens;
}

/** Where a run of tokens starts in one of the deletions and one of the insertions. */
interface RunStart {
  readonly d: number;
  readonly a: number;
  readonly i: number;
  readonly b: number;
  /** The most that its run can score, from the last time it was looked at */
  maxScore: number;
}

interface Run extends Omit<RunStart, "maxScore"> {
  readonly length: number;
  readonly score: number;
}

/**
 * Runs of tokens, within lines, deleted in one place and inserted in another. Longest runs match
 * first, so swapping two words moves both. Unless `ontoNewLines`, text bound for a line that
 * doesn't exist yet isn't moved, since it would land before that line is typed.
 */
export function findInlineMoves(
  oldText: string,
  newText: string,
  ontoNewLines = false,
): InlineMove[] {
  const hunks = diffCode(oldText, newText);
  const deletions = hunks.map((h) => tokensWithOffsets(oldText, h.start, h.start + h.deleteCount));
  const insertions = hunks.map((h) =>
    tokensWithOffsets(newText, h.newStart, h.newStart + h.insert.length),
  );
  const usedDeleted = deletions.map((tokens) => tokens.map(() => false));
  const usedInserted = insertions.map((tokens) => tokens.map(() => false));
  const isSpace = (token: Token | undefined) => token !== undefined && /^\s+$/.test(token.text);

  /** Returns the unused run from one token of a deletion and one of an insertion, if it's worth moving. */
  const getRun = ({ d, a, i, b }: RunStart): Run | null => {
    const [dTokens, iTokens] = [deletions[d]!, insertions[i]!];
    let length = 0;
    while (
      a + length < dTokens.length &&
      b + length < iTokens.length &&
      !usedDeleted[d]![a + length] &&
      !usedInserted[i]![b + length] &&
      dTokens[a + length]!.text === iTokens[b + length]!.text &&
      dTokens[a + length]!.text !== "\n"
    ) {
      length++;
    }
    // Don't count spaces at either end of the run
    let start = 0;
    while (start < length && isSpace(dTokens[a + start])) start++;
    let end = length;
    while (end > start && isSpace(dTokens[a + end - 1])) end--;
    const text = dTokens
      .slice(a + start, a + end)
      .map((t) => t.text)
      .join("");
    const score = text.replace(/\s/g, "").length;
    const isOnNewLine = !ontoNewLines && iTokens.slice(0, b + start).some((t) => t.text === "\n");
    return score >= 2 && /\w/.test(text) && !isOnNewLine
      ? { d, a: a + start, i, b: b + start, length: end - start, score }
      : null;
  };

  const starts: RunStart[] = [];
  deletions.forEach((dTokens, d) =>
    insertions.forEach((iTokens, i) => {
      if (d === i) return;
      for (let a = 0; a < dTokens.length; a++) {
        for (let b = 0; b < iTokens.length; b++) {
          if (dTokens[a]!.text === iTokens[b]!.text) {
            starts.push({ d, a, i, b, maxScore: Infinity });
          }
        }
      }
    }),
  );

  const moves: (InlineMove & { newOffset: number })[] = [];
  for (;;) {
    let best: Run | null = null;
    for (const start of starts) {
      // Runs only get shorter as others are used, so most don't need to be looked at again
      if (start.maxScore <= (best?.score ?? 0)) continue;
      const run = getRun(start);
      start.maxScore = run?.score ?? 0;
      if (run !== null && run.score > (best?.score ?? 0)) best = run;
    }
    if (best === null) break;
    const { d, a, i, b, length } = best;
    for (let k = 0; k < length; k++) {
      usedDeleted[d]![a + k] = true;
      usedInserted[i]![b + k] = true;
    }
    const first = deletions[d]![a]!;
    const last = deletions[d]![a + length - 1]!;
    const hunk = hunks[i]!;
    // Land where the insertion starts if the text leads it, or else after what's deleted
    const isAtStart = insertions[i]!.slice(0, b).every((t) => isSpace(t));
    moves.push({
      start: first.offset,
      end: last.offset + last.text.length,
      destination: isAtStart ? hunk.start : hunk.start + hunk.deleteCount,
      newOffset: insertions[i]![b]!.offset,
    });
  }
  return moves
    .sort((x, y) => x.newOffset - y.newOffset)
    .map(({ start, end, destination }) => ({ start, end, destination }));
}
