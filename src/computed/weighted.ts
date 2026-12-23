/** One of the layouts that an object is between, or a part of one, and how much of it there is. */
export interface Weighted<T> {
  readonly value: T;
  /** 1 for the only layout there is, and otherwise a share of 1. */
  readonly weight: number;
}

/** Returns how much of something there is, from 0 to 1, given the layouts that have it. */
export function getPresence(sides: readonly Weighted<unknown>[]): number {
  return sides.reduce((sum, { weight }) => sum + weight, 0);
}

/** Returns a number that's between those of some layouts, closest to the one with the most weight. */
export function blend<T>(sides: readonly Weighted<T>[], getNumber: (value: T) => number): number {
  const sum = sides.reduce((sum, { value, weight }) => sum + getNumber(value) * weight, 0);
  return sum / getPresence(sides);
}

/**
 * Matches up the parts of some layouts by key, so that each can move from its place in one to its
 * place in another. A key that a layout has more than once matches up in order.
 */
export function matchParts<T, P>(
  layouts: readonly Weighted<T>[],
  getParts: (layout: T) => readonly P[],
  getKey: (part: P) => unknown,
): Weighted<P>[][] {
  const matches: Weighted<P>[][] = [];
  const matchesByKey = new Map<unknown, Weighted<P>[][]>();
  for (const { value: layout, weight } of layouts.filter((side) => side.weight !== 0)) {
    const counts = new Map<unknown, number>();
    for (const value of getParts(layout)) {
      const key = getKey(value);
      const count = counts.get(key) ?? 0;
      counts.set(key, count + 1);
      const sameKey = matchesByKey.get(key) ?? [];
      matchesByKey.set(key, sameKey);
      if (sameKey[count] === undefined) {
        matches.push((sameKey[count] = []));
      }
      sameKey[count].push({ value, weight });
    }
  }
  return matches;
}
