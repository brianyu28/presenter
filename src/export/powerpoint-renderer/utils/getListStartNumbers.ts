import { TextLine } from "../../../utils/objects/text/getTextLines";

/**
 * Returns the number that each line's list starts from, or null for lines without numbers.
 * PowerPoint counts up from this number itself, so that lists are renumbered when they're edited.
 */
export function getListStartNumbers(lines: readonly TextLine[]): (number | null)[] {
  // The lists that a line could continue, from the outermost to the most deeply nested
  let lists: { readonly indent: number; readonly start: number; readonly end: number }[] = [];

  return lines.map(({ indent, marker }) => {
    const numberText = /^(\d+)\.$/.exec(marker?.text ?? "")?.[1];
    const number = numberText === undefined ? null : Number(numberText);
    const currentList = lists.find((list) => list.indent === indent);

    // Only more deeply indented text can be in the middle of a list
    lists = lists.filter((list) => list.indent < indent);
    if (number === null) {
      return null;
    }

    const start = currentList?.end === number - 1 ? currentList.start : number;
    lists.push({ end: number, indent, start });
    return start;
  });
}
