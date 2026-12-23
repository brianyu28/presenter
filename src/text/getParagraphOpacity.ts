import { clamp } from "../utils/core/clamp";

/**
 * Returns how visible a paragraph is, from 0 to 1, given how many paragraphs of its text object are
 * shown. Objects from libraries created before `paragraphs` was introduced might omit it.
 */
export function getParagraphOpacity(paragraphs: number | null | undefined, index: number): number {
  return paragraphs === null || paragraphs === undefined ? 1 : clamp(paragraphs - index, 0, 1);
}
