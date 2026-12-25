import { Located } from "./ast";

/**
 * Comments that are about some code are the ones on the lines right above it, with no blank line
 * in between, and one at the end of its last line. Everything that moves, copies, or removes code
 * takes its comments with it by these rules.
 */

/** A comment at the end of an item's line, like `circle, // Orbits the box`, which is about it. */
export interface TrailingComment {
  /** Where the comment is */
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** Where the comma after the item ends, or the item itself if there isn't one */
  readonly itemEnd: number;
}

/** The comma after an item in a list, which can have comments before it. */
export const COMMA = /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*,/;
// A line can end with a carriage return too, which isn't part of the comment
const LINE_COMMENT = /^[^\S\n]*(\/\/[^\r\n]*|\/\*(?:[^*\n]|\*(?!\/))*\*\/)[^\S\n]*(?=\n|$)/;
/** What can be after an item on its line: a comma, then a comment */
const LINE_END = /^[^\S\n]*(,[^\S\n]*)?(\/\/[^\n]*|\/\*(?:[^*\n]|\*(?!\/))*\*\/[^\S\n]*)?(\n|$)/;

/**
 * Returns where code starts, including the comments on the lines directly above it. Code that
 * doesn't start its line doesn't have any, since what's before it on the line isn't about it.
 */
export function getStartWithComments(code: string, item: Located): number {
  let start = item.start;
  let lineStart = code.lastIndexOf("\n", start - 1) + 1;
  if (code.slice(lineStart, start).trim() !== "") {
    return start;
  }
  while (lineStart > 0) {
    const previousStart = code.lastIndexOf("\n", lineStart - 2) + 1;
    const line = code.slice(previousStart, lineStart - 1);
    const text = line.trim();
    let commentStart: number | null = null;
    if (text.startsWith("//")) {
      commentStart = previousStart + line.indexOf("//");
    } else if (text.endsWith("*/")) {
      // A block comment can take up several lines, as long as it starts a line of its own
      const end = previousStart + line.lastIndexOf("*/");
      const blockStart = code.lastIndexOf("/*", end);
      const blockLineStart = code.lastIndexOf("\n", blockStart - 1) + 1;
      const isOwnLine = blockStart !== -1 && code.slice(blockLineStart, blockStart).trim() === "";
      commentStart = isOwnLine ? blockStart : null;
    }
    if (commentStart === null) {
      break;
    }
    start = commentStart;
    lineStart = code.lastIndexOf("\n", commentStart - 1) + 1;
  }
  return start;
}

/** Returns the comment after an item, if the item is the last thing on its line besides that. */
export function getTrailingComment(code: string, item: Located): TrailingComment | null {
  const comma = COMMA.exec(code.slice(item.end));
  const isSameLine = comma !== null && !comma[0].includes("\n");
  const itemEnd = item.end + (isSameLine ? comma[0].length : 0);
  const comment = LINE_COMMENT.exec(code.slice(itemEnd));
  if (comment === null) {
    return null;
  }
  const start = itemEnd + comment[0].indexOf(comment[1]!);
  return { start, end: start + comment[1]!.length, text: comment[1]!, itemEnd };
}

/** Returns where code ends, including a comment at the end of its line. */
export function getEndWithComment(code: string, item: Located): number {
  return getTrailingComment(code, item)?.end ?? item.end;
}

/** Whether an item is the last thing on its line, apart from a comma and a comment. */
export function isLastOnLine(code: string, item: Located): boolean {
  return LINE_END.test(code.slice(item.end));
}

/** Whether some code has a comment in it. */
export function hasComment(text: string): boolean {
  return /\/[/*]/.test(text);
}
