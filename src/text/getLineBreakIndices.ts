// Non-breaking spaces are left out, so that they keep words together
const BREAKING_SPACE = /[ \t\u2000-\u2006\u2008-\u200b\u205f\u3000]/;

// Chinese and Japanese text can wrap between any two characters, except around some punctuation
const CJK_CHARACTER = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const NO_BREAK_BEFORE =
  /[!%),.:;?\]}¢°’”‰、。々〉》」』】〕〗〙〛〜ぁぃぅぇぉっゃゅょゎ\u309b\u309cゝゞ\u30fbァィゥェォッャュョヮヵヶーヽヾ！％），．：；？］｝～]/;
const NO_BREAK_AFTER = /[$(£¥[{‘“〈《「『【〔〖〘〚（［｛￥]/;

/** Returns the indices where a line of text can wrap, i.e. where a new line can start. */
export function getLineBreakIndices(text: string): number[] {
  const indices: number[] = [];
  for (let index = 1; index < text.length; index++) {
    if (canBreakAt(text, index)) {
      indices.push(index);
    }
  }
  return indices;
}

/** Returns the index after the last character that isn't a space. */
export function getIndexBeforeSpaces(text: string, start: number, end: number): number {
  let index = end;
  while (index > start && BREAKING_SPACE.test(text.charAt(index - 1))) {
    index--;
  }
  return index;
}

function canBreakAt(text: string, index: number): boolean {
  const previous = text.charAt(index - 1);
  const next = text.charAt(index);

  // Spaces stay at the end of a line, where they aren't visible
  if (BREAKING_SPACE.test(next)) {
    return false;
  }
  if (BREAKING_SPACE.test(previous)) {
    return true;
  }
  if (previous === "—") {
    return !NO_BREAK_BEFORE.test(next);
  }
  // Break after hyphens within words, but not in negative numbers or options like `--help`
  if (previous === "-" || previous === "–") {
    return /[\p{L}\p{N}]/u.test(text.charAt(index - 2)) && /\p{L}/u.test(next);
  }
  if (CJK_CHARACTER.test(previous) || CJK_CHARACTER.test(next)) {
    return !NO_BREAK_AFTER.test(previous) && !NO_BREAK_BEFORE.test(next);
  }
  return false;
}
