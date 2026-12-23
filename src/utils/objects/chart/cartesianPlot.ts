import { Position } from "../../../types/Position";
import { Box } from "./annotations";
import { ChartScene } from "./ChartScene";
import { clampUnit, lerp } from "./math";
import { ModelItem, ModelSeries } from "./model";
import { getAxis } from "./scale";
import { ChartX } from "./types";

interface Slot {
  readonly center: number;
  readonly size: number;
}

/** Where things go in a bar, line, area or scatter chart. */
export type CartesianPlot = ReturnType<typeof getCartesianPlot>;

/**
 * Works out where things go inside the `edges` of a chart's plot. Along the x axis, positions are
 * called `u`, and along the y axis `v`, since a horizontal chart swaps which way they go.
 */
export function getCartesianPlot(scene: ChartScene, edges: Box) {
  const { chart, getAmount, layouts, model } = scene;
  const { categories } = model;
  const isHorizontal = chart.horizontal;

  // Positions along each axis
  const [startU, endU] = isHorizontal ? [edges.top, edges.bottom] : [edges.left, edges.right];
  const [startV, endV] = isHorizontal ? [edges.left, edges.right] : [edges.bottom, edges.top];
  const toPoint = (u: number, v: number): Position =>
    isHorizontal ? Position({ x: v, y: u }) : Position({ x: u, y: v });
  const yAxis = getAxis(layouts.map(({ value, weight }) => ({ value: value.yRange, weight })));
  const xRanges = layouts.flatMap(({ value: { xRange }, weight }) =>
    xRange === null ? [] : [{ value: xRange, weight }],
  );
  const xAxis = xRanges.length === 0 ? null : getAxis(xRanges);
  const getV = (value: number, total: number) => lerp(startV, endV, yAxis.place(value, total));
  const baseline = lerp(startV, endV, yAxis.baseline);
  const getU = (x: number) => lerp(startU, endU, xAxis?.place(x, 1) ?? 0);

  const slots = xAxis === null ? getCategorySlots(scene, startU, endU) : [];
  const { barDistance } = model;
  const getSlot = (item: ModelItem): Slot =>
    xAxis === null
      ? slots[item.x]!
      : {
          center: getU(item.x),
          size: Math.abs(getU(item.x + barDistance / 2) - getU(item.x - barDistance / 2)),
        };

  /** Returns the part of the x axis that a category, number or time takes up. */
  const findSlot = (x: ChartX): Slot | null => {
    if (xAxis === null) {
      const label = String(x);
      return slots[categories.findIndex((category) => category.label === label)] ?? null;
    }
    return typeof x === "string" ? null : { center: getU(+x), size: 0 };
  };

  // Where each value starts and ends, side by side or stacked
  const stack = getAmount("stacked", (stacked) => stacked !== false);
  const percent = getAmount("stacked", (stacked) => stacked === "percent");
  const totals = new Map<number, { positive: number; negative: number }>();
  const stacks = model.series.map((series) =>
    series.items.map((item) => {
      const amount = stack * series.stackable;
      const value = getValue(series, item, amount);
      const total = totals.get(item.x) ?? { positive: 0, negative: 0 };
      totals.set(item.x, total);
      const side = value < 0 ? "negative" : "positive";
      const base = amount * total[side];
      total[side] += value * series.stackable;
      return { value, base };
    }),
  );
  const getTotal = (item: ModelItem) => {
    const { positive, negative } = totals.get(item.x)!;
    return positive - negative;
  };
  const getItemV = (s: number, i: number, end: "base" | "top") => {
    const { value, base } = stacks[s]![i]!;
    return getV(end === "top" ? base + value : base, getTotal(model.series[s]!.items[i]!));
  };

  // Bars and points grow one after another, and lines are drawn from one end to the other
  const slotCount = Math.max(
    1,
    xAxis === null ? categories.length : Math.max(...model.series.map((s) => s.items.length)),
  );
  const getGrowth = (u: number) => {
    if (chart.drawn >= 1) {
      return 1;
    }
    const stagger = clampUnit(chart.stagger);
    const fraction = clampUnit((u - startU) / (endU - startU) - 0.5 / slotCount);
    const length = 1 - (stagger * (slotCount - 1)) / slotCount;
    return clampUnit((chart.drawn - stagger * fraction) / length);
  };

  return {
    ...{ scene, edges, startU, endU, startV, endV, toPoint },
    ...{ xAxis, yAxis, baseline, getV, slots, getSlot, findSlot },
    ...{ stack, percent, stacks, totals, getTotal, getItemV, getGrowth },
  };
}

/**
 * Returns the value to draw for an item. Bars grow from zero as they're added. Lines are at the
 * value from the start, and are drawn out to it, except for new parts of a stack.
 */
function getValue(series: ModelSeries, item: ModelItem, stack: number): number {
  const lineLevel = series.isKept ? item.level : lerp(item.level, item.amount, stack);
  return lerp(lineLevel, item.amount, series.weights.bar);
}

/**
 * Returns the part of the x axis that each category takes up. Categories slide to their new places
 * when they're reordered, and grow or shrink where they're added or removed.
 */
function getCategorySlots(
  { model: { categories, categoryCount } }: ChartScene,
  start: number,
  end: number,
): Slot[] {
  const getSide = (count: number, key: "fromIndex" | "toIndex") => {
    const slotSize = count > 0 ? (end - start) / count : 0;
    let after = start;
    return categories.map((category) => {
      const index = category[key];
      if (index < 0) {
        // Missing categories take up no space, after the one before them
        return { start: after, size: 0 };
      }
      after = start + (index + 1) * slotSize;
      return { start: start + index * slotSize, size: slotSize };
    });
  };
  const before = getSide(categoryCount.from, "fromIndex");
  const after = getSide(categoryCount.to, "toIndex");
  return categories.map((_, c) => {
    const slotStart = lerp(before[c]!.start, after[c]!.start, categoryCount.progress);
    const size = lerp(before[c]!.size, after[c]!.size, categoryCount.progress);
    return { center: slotStart + size / 2, size };
  });
}
