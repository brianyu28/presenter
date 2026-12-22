import type { EquationPart } from "../../../equation/types/EquationLayout";

/** A part of one equation and the part of another that it becomes, by index. */
export type PartPair = readonly [from: number, to: number];

export interface EquationMatch {
  readonly pairs: readonly PartPair[];
  /** What parts with the same key change between, for those that aren't in pairs */
  readonly replacements: readonly PartReplacement[];
}

/** Parts with a key that other parts take the place of. */
export interface PartReplacement {
  readonly from: readonly number[];
  readonly to: readonly number[];
}

/** A part to match, with how large it's drawn compared to the equation's font size. */
export interface MatchablePart extends Pick<EquationPart, "name" | "base" | "keys"> {
  readonly scale: number;
}

/** How much a difference in size counts against a match, compared to a difference in position */
const SCALE_WEIGHT = 40;

/** How much each pair that a match would cross counts against it */
const CROSSING_WEIGHT = 2;

/**
 * Finds which parts of an equation become which parts of another.
 *
 * Parts with the same key match first, including one that's in several places, which splits into
 * copies or merges from them. The longest runs of the same parts match next, down to single ones,
 * which prefer to stay in order and near where they were. An exponent, or anything else that's
 * attached to a part, only matches along with what it's attached to, or with what replaces that.
 */
export function matchEquationParts(
  from: readonly MatchablePart[],
  to: readonly MatchablePart[],
): EquationMatch {
  const matcher = new Matcher(from, to);
  const replacements: PartReplacement[] = [];

  for (const { fromUses, toUses } of getSharedKeys(from, to)) {
    const count = Math.max(fromUses.length, toUses.length);
    const usedBefore = { from: new Set(matcher.usedFrom), to: new Set(matcher.usedTo) };
    for (let i = 0; i < count; i++) {
      // With more on one side than the other, each of the few is shared between some of the many
      const fromUse = fromUses[Math.floor((i * fromUses.length) / count)]!;
      const toUse = toUses[Math.floor((i * toUses.length) / count)]!;
      const isFree = (used: ReadonlySet<number>) => (part: number) => !used.has(part);
      const isCopied = fromUses.length < count;
      const isMerged = toUses.length < count;
      const fromParts = fromUse.filter(isFree(isCopied ? new Set() : matcher.usedFrom));
      const toParts = toUse.filter(isFree(isMerged ? new Set() : matcher.usedTo));
      const pairs = matcher.match(fromParts, toParts, true);

      const [pairedFrom, pairedTo] = [
        new Set(pairs.map(([a]) => a)),
        new Set(pairs.map(([, b]) => b)),
      ];
      const replaced: PartReplacement = {
        from: fromParts.filter((part) => !pairedFrom.has(part) && !usedBefore.from.has(part)),
        to: toParts.filter((part) => !pairedTo.has(part) && !usedBefore.to.has(part)),
      };
      if (replaced.from.length > 0 && replaced.to.length > 0) {
        replacements.push(replaced);
        matcher.connect(replaced);
      }
    }
    // Parts with a key only match others with it
    fromUses.flat().forEach((part) => matcher.usedFrom.add(part));
    toUses.flat().forEach((part) => matcher.usedTo.add(part));
  }

  matcher.match(
    from.map((_, index) => index).filter((index) => !matcher.usedFrom.has(index)),
    to.map((_, index) => index).filter((index) => !matcher.usedTo.has(index)),
    false,
  );
  return { pairs: matcher.pairs, replacements };
}

/**
 * Returns which parts have each key that both equations have, separately for each time it's used.
 * Keys with fewer parts are first, so that a key inside another one is matched before it.
 */
function getSharedKeys(from: readonly MatchablePart[], to: readonly MatchablePart[]) {
  const fromKeys = getUsesByKey(from);
  const toKeys = getUsesByKey(to);
  return Array.from(fromKeys, ([name, fromUses]) => ({ fromUses, toUses: toKeys.get(name) ?? [] }))
    .filter(({ toUses }) => toUses.length > 0)
    .sort((a, b) => a.fromUses[0]!.length - b.fromUses[0]!.length);
}

function getUsesByKey(parts: readonly MatchablePart[]): Map<string, number[][]> {
  const usesByKey = new Map<string, number[][]>();
  parts.forEach(({ keys }, index) => {
    for (const { name, use } of keys) {
      const uses = usesByKey.get(name) ?? [];
      usesByKey.set(name, uses);
      (uses[use] ??= []).push(index);
    }
  });
  // Uses with nothing in them have no parts to say so
  usesByKey.forEach((uses, name) => usesByKey.set(name, uses.filter(Boolean)));
  return usesByKey;
}

/** Matches runs of parts, keeping track of what's been matched so far. */
class Matcher {
  readonly pairs: PartPair[] = [];
  readonly usedFrom = new Set<number>();
  readonly usedTo = new Set<number>();
  private readonly partnersByFrom = new Map<number, Set<number>>();

  constructor(
    private readonly from: readonly MatchablePart[],
    private readonly to: readonly MatchablePart[],
  ) {}

  /**
   * Matches the longest run of the same parts among those listed, then the next longest, until none
   * are left. In a key, a part can match without what it's attached to if that isn't in the key.
   */
  match(fromParts: readonly number[], toParts: readonly number[], isKey: boolean): PartPair[] {
    const added: PartPair[] = [];
    const freeFrom = new Set(fromParts);
    const freeTo = new Set(toParts);
    const [fromBases, toBases] = [this.from, this.to].map((parts, side) => {
      const listed = new Set(side === 0 ? fromParts : toParts);
      return parts.map(({ base }) => (isKey && base !== null && !listed.has(base) ? null : base));
    }) as [(number | null)[], (number | null)[]];

    for (;;) {
      const run = this.findBestRun(fromParts, toParts, freeFrom, freeTo, fromBases, toBases);
      if (run === null) {
        return added;
      }
      for (const [a, b] of run) {
        added.push([a, b]);
        this.pairs.push([a, b]);
        freeFrom.delete(a);
        freeTo.delete(b);
        this.usedFrom.add(a);
        this.usedTo.add(b);
        this.connect({ from: [a], to: [b] });
      }
    }
  }

  /** Lets what's attached to some parts match what's attached to others. */
  connect({ from, to }: PartReplacement): void {
    for (const a of from) {
      const partners = this.partnersByFrom.get(a) ?? new Set();
      this.partnersByFrom.set(a, partners);
      to.forEach((b) => partners.add(b));
    }
  }

  private findBestRun(
    fromParts: readonly number[],
    toParts: readonly number[],
    freeFrom: ReadonlySet<number>,
    freeTo: ReadonlySet<number>,
    fromBases: readonly (number | null)[],
    toBases: readonly (number | null)[],
  ): PartPair[] | null {
    let best: { fromEnd: number; toEnd: number; length: number; score: number } | null = null;
    let previousLengths: number[] = new Array(toParts.length + 1).fill(0);
    for (let i = 1; i <= fromParts.length; i++) {
      const lengths: number[] = new Array(toParts.length + 1).fill(0);
      const a = fromParts[i - 1]!;
      for (let j = 1; freeFrom.has(a) && j <= toParts.length; j++) {
        const b = toParts[j - 1]!;
        if (
          !freeTo.has(b) ||
          this.from[a]!.name !== this.to[b]!.name ||
          (fromBases[a] === null) !== (toBases[b] === null)
        ) {
          continue;
        }

        // Parts next to each other here also have to be in the whole equation
        const isAfterPrevious = fromParts[i - 2] === a - 1 && toParts[j - 2] === b - 1;
        const longest = (isAfterPrevious ? previousLengths[j - 1]! : 0) + 1;
        lengths[j] = longest;
        if (best !== null && longest < best.length) {
          continue;
        }
        const length = this.getAttachedLength(a, b, longest, fromBases, toBases);
        if (length === 0 || (best !== null && length < best.length)) {
          continue;
        }
        const score = this.getScore(a, b, fromParts, toParts, i, j);
        if (best === null || length > best.length || score > best.score) {
          best = { fromEnd: a, toEnd: b, length, score };
        }
      }
      previousLengths = lengths;
    }
    if (best === null) {
      return null;
    }
    const { fromEnd, length, toEnd } = best;
    return Array.from({ length }, (_, k): PartPair => [
      fromEnd - length + 1 + k,
      toEnd - length + 1 + k,
    ]);
  }

  /**
   * Shortens a run that ends with two parts until it has what each of its parts is attached to,
   * besides what's already matched.
   */
  private getAttachedLength(
    fromEnd: number,
    toEnd: number,
    length: number,
    fromBases: readonly (number | null)[],
    toBases: readonly (number | null)[],
  ): number {
    let start = fromEnd - length + 1;
    const offset = toEnd - fromEnd;
    for (let a = start; a <= fromEnd; a++) {
      const fromBase = fromBases[a] ?? null;
      const toBase = toBases[a + offset] ?? null;
      if (fromBase === null || toBase === null) {
        continue;
      }
      const isInRun = fromBase >= start && toBase - fromBase === offset;
      if (!isInRun && !this.partnersByFrom.get(fromBase)?.has(toBase)) {
        start = a + 1;
      }
    }
    return fromEnd - start + 1;
  }

  /** Returns how good a run is, compared to others with the same length, by the parts at its end. */
  private getScore(
    a: number,
    b: number,
    fromParts: readonly number[],
    toParts: readonly number[],
    i: number,
    j: number,
  ): number {
    // A letter goes where its exponent went
    const isHeld = this.pairs.some(([p, q]) => this.from[p]!.base === a && this.to[q]!.base === b);
    const crossingCount = this.pairs.filter(([p, q]) => p < a !== q < b).length;
    const distance = Math.abs(i / fromParts.length - j / toParts.length);
    const scaleDifference = Math.abs(this.from[a]!.scale - this.to[b]!.scale);
    return (
      (isHeld ? 1000 : 0) -
      crossingCount * CROSSING_WEIGHT -
      scaleDifference * SCALE_WEIGHT -
      distance
    );
  }
}
