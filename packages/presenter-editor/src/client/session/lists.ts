import type { RecordedList, Runtime } from "../../runtime/runtime";
import { ListItem, ListSite } from "../../shared/protocol";

/** The code that added something to a list. */
export interface FoundItem {
  readonly item: ListItem;
  /** How many things the same code added, which is more than one for something like `...labels` */
  readonly count: number;
  /** How many times the list was made, which is more than once if it's in a function */
  readonly listCount: number;
  /** The list that this one is written directly inside of, like a build in a slide's animations */
  readonly parentSite: ListSite | null;
  /** Where the things that the code added start */
  readonly startIndex: number;
}

/**
 * Finds the code that put an item into a list, like a slide's objects or a presentation's slides.
 * Prefers code for only that item, over code that adds it along with others.
 */
export function findItem(
  runtime: Runtime,
  items: object[],
  index: number,
  /** Whether to only use a list that has all of the items */
  isWhole = false,
): FoundItem | null {
  const matches = runtime.lists.flatMap((list) => {
    const contents = list.elements.flat();
    if (isWhole && contents.length !== items.length) {
      return [];
    }
    return getPositions(items, contents).flatMap((position) => {
      const found = findElement(list, index - position);
      return found === null
        ? []
        : [
            {
              item: { list: list.site, index: found.elementIndex },
              count: list.elements[found.elementIndex]!.length,
              listCount: runtime.lists.filter(({ site }) => site === list.site).length,
              parentSite: list.parentSite,
              startIndex: position + found.start,
              size: contents.length,
            },
          ];
    });
  });
  // The largest list is the closest to what's actually on the slide
  matches.sort((a, b) => Number(a.count > 1) - Number(b.count > 1) || b.size - a.size);
  return matches[0] ?? null;
}

/** Returns everywhere that a list's contents appear, all together, in a longer list. */
function getPositions(items: object[], contents: object[]): number[] {
  return items.flatMap((_, position) =>
    position + contents.length <= items.length &&
    contents.every((content, offset) => content === items[position + offset])
      ? [position]
      : [],
  );
}

/** Returns which of a list's elements added the item at an index. */
function findElement(
  { elements }: RecordedList,
  index: number,
): { elementIndex: number; start: number } | null {
  let start = 0;
  for (const [elementIndex, { length }] of elements.entries()) {
    if (index >= start && index < start + length) {
      return { elementIndex, start };
    }
    start += length;
  }
  return null;
}
