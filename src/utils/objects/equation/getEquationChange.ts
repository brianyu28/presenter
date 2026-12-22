import type { EquationLayout, EquationPart } from "../../../equation/types/EquationLayout";
import { EquationMatch, matchEquationParts, PartPair } from "./matchEquationParts";

/** How one equation's parts change into another's, with every part in one of the lists. */
export interface EquationChange extends EquationMatch {
  /** Pairs that pass others on the way, with whether they go above or below them */
  readonly passing: ReadonlyMap<PartPair, "above" | "below">;
  /** Parts of the old equation that aren't in the new one */
  readonly removed: readonly number[];
  /** Parts of the new equation that weren't in the old one */
  readonly added: readonly number[];
}

const changeByLayouts = new WeakMap<EquationLayout, WeakMap<EquationLayout, EquationChange>>();

/** Returns how one layout's parts change into another's, which is only found once for each two. */
export function getEquationChange(from: EquationLayout, to: EquationLayout): EquationChange {
  const changeByTo = changeByLayouts.get(from) ?? new WeakMap<EquationLayout, EquationChange>();
  changeByLayouts.set(from, changeByTo);
  let change = changeByTo.get(to);
  if (change === undefined) {
    const { pairs, replacements } = matchEquationParts(getParts(from), getParts(to));
    const usedFrom = new Set([
      ...pairs.map(([part]) => part),
      ...replacements.flatMap((replacement) => replacement.from),
    ]);
    const usedTo = new Set([
      ...pairs.map(([, part]) => part),
      ...replacements.flatMap((replacement) => replacement.to),
    ]);
    change = {
      pairs,
      replacements,
      passing: getPassingPairs(pairs),
      removed: getIndices(from).filter((part) => !usedFrom.has(part)),
      added: getIndices(to).filter((part) => !usedTo.has(part)),
    };
    changeByTo.set(to, change);
  }
  return change;
}

function getParts({ parts = [], shapes }: EquationLayout) {
  return parts.map((part: EquationPart) => {
    const [a, b] = shapes[part.shapes[0]!]!.transform;
    return { ...part, scale: Math.hypot(a, b) };
  });
}

function getIndices({ parts = [] }: EquationLayout): number[] {
  return parts.map((_, index) => index);
}

/**
 * Returns the fewest pairs, or close to it, that leave the others in the same order without them.
 * They go above the others, except that when some go each way, those going back go below.
 */
function getPassingPairs(pairs: readonly PartPair[]): Map<PartPair, "above" | "below"> {
  const isCrossing = ([a, b]: PartPair, [c, d]: PartPair) => (a - c) * (b - d) < 0;
  const crossedByPair = new Map(
    pairs.map((pair) => [pair, new Set(pairs.filter((other) => isCrossing(pair, other)))]),
  );
  const isForwardByPair = new Map<PartPair, boolean>();
  for (;;) {
    let most: PartPair | null = null;
    for (const [pair, crossed] of crossedByPair) {
      if (crossed.size > (most === null ? 0 : crossedByPair.get(most)!.size)) {
        most = pair;
      }
    }
    if (most === null) {
      const canGoBelow = new Set(isForwardByPair.values()).size > 1;
      return new Map(
        Array.from(isForwardByPair, ([pair, isForward]) => [
          pair,
          canGoBelow && !isForward ? "below" : "above",
        ]),
      );
    }
    const crossed = Array.from(crossedByPair.get(most)!);
    const [from] = most;
    const passedCount = crossed.filter(([other]) => other > from).length;
    isForwardByPair.set(most, passedCount * 2 >= crossed.length);
    for (const other of crossed) {
      crossedByPair.get(other)!.delete(most);
    }
    crossedByPair.delete(most);
  }
}
