/**
 * Throws if a list of objects or animations has something else in it, such as `undefined`, which
 * would otherwise fail later, somewhere that can't say which list it was.
 */
export function checkListItems(items: readonly unknown[], list: string, allowsFalse = false): void {
  for (const [index, item] of items.entries()) {
    if (Array.isArray(item)) {
      checkListItems(item, list, allowsFalse);
    } else if (item === false && allowsFalse) {
      // What `condition && object` leaves in a list of objects, which draws nothing
      continue;
    } else if (typeof item !== "object" || item === null) {
      throw new Error(
        `There's ${String(item)} in ${list}, as item ${index + 1}. If that item is imported, check ` +
          "whether its file imports this one back, which leaves it undefined until both have loaded.",
      );
    }
  }
}
