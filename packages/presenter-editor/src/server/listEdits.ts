import type MagicString from "magic-string";

import { Located } from "./ast";
import {
  COMMA,
  getEndWithComment,
  getStartWithComments,
  getTrailingComment,
  hasComment,
} from "./comments";

/**
 * Returns items' code for another list, with the comments that go with them. If there are any, each
 * item has a line of its own that ends in a comma, and there are line breaks around all of them.
 */
export function getItemsCode(code: string, items: Located[], indent = ""): string {
  const texts = items.map((item) => {
    const trailing = getTrailingComment(code, item);
    return {
      text: code.slice(getStartWithComments(code, item), item.end),
      comment: trailing?.text ?? null,
    };
  });
  if (texts.every(({ comment, text }) => comment === null && !hasComment(text))) {
    return texts.map(({ text }) => text).join(", ");
  }
  const lines = texts.map(
    ({ comment, text }) => `\n${indent}${text},${comment === null ? "" : ` ${comment}`}`,
  );
  return `${lines.join("")}\n`;
}

/** Adds items after one that's in a list, using a new line for each if the list does. */
export function insertAfterItem(
  output: MagicString,
  code: string,
  item: Located,
  newItems: string[],
): void {
  const lineStart = code.lastIndexOf("\n", item.start) + 1;
  const indent = code.slice(lineStart, item.start);
  const isOwnLine = /^\s*$/.test(indent);
  const trailing = isOwnLine ? getTrailingComment(code, item) : null;
  if (trailing === null) {
    // Adding straight after the item keeps any comma after it
    const separator = isOwnLine ? `,\n${indent}` : ", ";
    output.appendLeft(item.end, newItems.map((newItem) => separator + newItem).join(""));
    return;
  }
  // The comment is about the item, so the new ones go after it
  const hasComma = trailing.itemEnd > item.end;
  if (!hasComma) {
    output.appendLeft(item.end, ",");
  }
  const lines = newItems.map((newItem) => `\n${indent}${newItem}`).join(",");
  output.appendLeft(trailing.end, hasComma ? `${lines},` : lines);
}

/** Adds an item before one that's in a list, on its own line if the other one is. */
export function insertBeforeItem(
  output: MagicString,
  code: string,
  item: Located,
  newItem: string,
): void {
  const lineStart = code.lastIndexOf("\n", item.start) + 1;
  const indent = code.slice(lineStart, item.start);
  const separator = /^\s*$/.test(indent) ? `,\n${indent}` : ", ";
  output.appendLeft(getStartWithComments(code, item), newItem + separator);
}

/** Adds to the end of a list, like an object's properties. */
export function insertIntoList(
  output: MagicString,
  code: string,
  existingItems: Located[],
  newItems: string[],
  emptyPosition: number,
): void {
  const lastItem = existingItems.at(-1);
  if (lastItem === undefined) {
    output.appendLeft(emptyPosition, ` ${newItems.join(", ")} `);
  } else {
    insertAfterItem(output, code, lastItem, newItems);
  }
}

/** Removes some of a list's items, along with their comments, commas, and lines. */
export function removeFromList(
  output: MagicString,
  code: string,
  items: Located[],
  removedItems: Located[],
): void {
  const remainingItems = items.filter((item) => !removedItems.includes(item));
  for (const item of removedItems) {
    const start = getStartWithComments(code, item);
    const trailing = getTrailingComment(code, item);
    const comma = COMMA.exec(code.slice(item.end));
    if (comma !== null) {
      removeWithLine(output, code, start, trailing?.end ?? item.end + comma[0].length);
      continue;
    }
    // There isn't a comma after the last item, so the one before it needs to go instead
    const previousItem = remainingItems.findLast(({ end }) => end <= item.start);
    const previousComma = previousItem && COMMA.exec(code.slice(previousItem.end));
    if (previousItem === undefined || previousComma === null || previousComma === undefined) {
      removeWithLine(output, code, start, trailing?.end ?? item.end);
    } else if (code.slice(previousItem.end, start).includes("\n")) {
      // The item has its own lines, so only the comma before them goes with it
      const commaEnd = previousItem.end + previousComma[0].length;
      output.remove(commaEnd - 1, commaEnd);
      removeWithLine(output, code, start, trailing?.end ?? item.end);
    } else {
      // The space after the item is kept, like the one before `}` in `{ a, b }`
      output.remove(previousItem.end, trailing?.end ?? item.end);
    }
  }
}

/** Removes a statement, along with the comments that are about it. */
export function removeStatement(output: MagicString, code: string, statement: Located): void {
  removeWithLine(
    output,
    code,
    getStartWithComments(code, statement),
    getEndWithComment(code, statement),
  );
}

/** Removes code, along with the rest of its lines if there's nothing else on them. */
export function removeWithLine(
  output: MagicString,
  code: string,
  start: number,
  end: number,
): void {
  const before = /(^|\n)[^\S\n]*$/.exec(code.slice(0, start));
  const after = /^[^\S\n]*(\n|$)/.exec(code.slice(end));
  if (before !== null && after !== null) {
    output.remove(before.index + before[1]!.length, end + after[0].length);
  } else {
    const space = /^[^\S\n]*/.exec(code.slice(end))![0];
    output.remove(start, end + space.length);
  }
}
