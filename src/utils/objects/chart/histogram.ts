import { getRoundStep } from "./scale";
import { ChartPoint } from "./types";

export interface HistogramOptions {
  /** The most bins there can be, or where each one starts, along with where the last one ends. */
  readonly bins?: number | readonly number[];
}

/**
 * Counts how many values are in each of some ranges, called bins, to use as a chart's `data`. Bins
 * have round edges, like 5 or 10, and include values where they start but not where they end,
 * except for the last. For example, `Chart({ data: histogram(ages, { bins: 10 }), barGap: 0 })`.
 */
export function histogram(
  values: readonly number[],
  { bins = 10 }: HistogramOptions = {},
): ChartPoint[] {
  const numbers = values.filter((value) => Number.isFinite(value));
  const edges = typeof bins === "number" ? getRoundEdges(numbers, bins) : [...bins];
  edges.sort((a, b) => a - b);
  const counts = new Array<number>(Math.max(0, edges.length - 1)).fill(0);
  for (const value of numbers) {
    if (value === edges.at(-1)) {
      counts[counts.length - 1]! += 1;
      continue;
    }
    const index = edges.findIndex(
      (edge, i) => value >= edge && value < (edges[i + 1] ?? -Infinity),
    );
    if (index >= 0) {
      counts[index]! += 1;
    }
  }
  // Each bin's bar goes in the middle of it
  return counts.map((count, i) => ({ x: (edges[i]! + edges[i + 1]!) / 2, y: count }));
}

function getRoundEdges(values: readonly number[], count: number): number[] {
  if (values.length === 0) {
    return [];
  }
  const low = values.reduce((a, b) => Math.min(a, b));
  const high = values.reduce((a, b) => Math.max(a, b));
  const getEnds = (step: number): [first: number, last: number] => {
    const first = Math.floor(low / step + 1e-9);
    return [first, Math.max(first + 1, Math.ceil(high / step - 1e-9))];
  };
  // Values on both sides of zero always take two bins
  const mostBins = Math.max(count, low < 0 && high > 0 ? 2 : 1);
  let step = getRoundStep(high - low, count);
  let [first, last] = getEnds(step);
  while (last - first > mostBins) {
    step = getRoundStep(step * 1.5, 1);
    [first, last] = getEnds(step);
  }
  // Rounded so that edges like 0.3 aren't off by a rounding error, which values could land beside
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}
