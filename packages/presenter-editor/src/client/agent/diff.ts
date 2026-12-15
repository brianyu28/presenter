/** A line of a file, and whether a change added it, removed it, or left it. */
export interface DiffLine {
  readonly type: "same" | "added" | "removed";
  readonly text: string;
}

/** The most lines that are compared line by line, past what's the same at the start and end. */
const MAX_COMPARED_LINES = 4000;

/** Returns the lines of two versions of a file, marked with how they changed. */
export function getDiff(before: string, after: string): DiffLine[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++;
  }
  const middleA = a.slice(start, a.length - end);
  const middleB = b.slice(start, b.length - end);
  const same = (text: string): DiffLine => ({ type: "same", text });
  return [
    ...a.slice(0, start).map(same),
    ...compare(middleA, middleB),
    ...a.slice(a.length - end).map(same),
  ];
}

/** Finds the longest run of lines that two lists have in common, in order. */
function compare(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > (MAX_COMPARED_LINES * MAX_COMPARED_LINES) / 16) {
    return [
      ...a.map((text): DiffLine => ({ type: "removed", text })),
      ...b.map((text): DiffLine => ({ type: "added", text })),
    ];
  }
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i]![j] =
        a[i] === b[j]
          ? lengths[i + 1]![j + 1]! + 1
          : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ type: "same", text: a[i]! });
      i++;
      j++;
    } else if (i < a.length && (j === b.length || lengths[i + 1]![j]! >= lengths[i]![j + 1]!)) {
      // Lines that were taken away come before the ones that replace them
      lines.push({ type: "removed", text: a[i]! });
      i++;
    } else {
      lines.push({ type: "added", text: b[j]! });
      j++;
    }
  }
  return lines;
}

/** Returns the changed lines with a few lines around each change, and gaps between them. */
export function getHunks(lines: DiffLine[], context = 3): (DiffLine | null)[] {
  const isNear = lines.map((_, index) =>
    lines
      .slice(Math.max(0, index - context), index + context + 1)
      .some(({ type }) => type !== "same"),
  );
  const result: (DiffLine | null)[] = [];
  lines.forEach((line, index) => {
    if (isNear[index]) {
      if (result.length > 0 && !isNear[index - 1]) {
        result.push(null);
      }
      result.push(line);
    }
  });
  return result;
}
