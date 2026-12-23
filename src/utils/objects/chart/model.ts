import { Color } from "../../../types/Color";
import { blendColors, getUniqueKeys, lerp, mergeKeys } from "./math";
import { ChartXType, isStackable, ReadChart, ReadPoint, ReadSeries } from "./readChartData";
import {
  ChartColors,
  ChartError,
  ChartKind,
  ChartProps,
  ChartSeriesKind,
  ChartX,
  DEFAULT_CHART_COLORS,
  isPolar,
} from "./types";

/** A property's value before and after a change, or the same value twice if it isn't changing. */
export interface Change<T> {
  readonly from: T;
  readonly to: T;
  readonly progress: number;
}

/** An error bar: how far below and above its value it goes, and how visible it is. */
export interface ModelError {
  readonly below: number;
  readonly above: number;
  readonly presence: number;
}

/** A value in a series, partway through any change. */
export interface ModelItem {
  /** The value's category, by index, or its number or time. */
  readonly x: number;
  /** The value, which grows from zero as it's added and shrinks to zero as it's removed. */
  readonly amount: number;
  /** The value, which stays the same as it's added or removed, for lines to be drawn to. */
  readonly level: number;
  /** Whether lines go through the value before and after the change. */
  readonly isLinkedBefore: boolean;
  readonly isLinkedAfter: boolean;
  /** 1 for a value in the chart, and between 0 and 1 while it's added or removed. */
  readonly presence: number;
  readonly error: ModelError;
  readonly color: Color;
  /** 1 unless something else is highlighted. */
  readonly focus: number;
}

export interface ModelSeries {
  readonly name: string;
  readonly color: Color;
  readonly presence: number;
  /** Whether the series is in the chart both before and after the change. */
  readonly isKept: boolean;
  readonly focus: number;
  /** How much the series is drawn as each kind, which blend while its kind changes. */
  readonly weights: Readonly<Record<ChartSeriesKind, number>>;
  /** 1 if the series is part of the stacks in a stacked chart, and 0 for lines drawn over them. */
  readonly stackable: number;
  /** Overrides of the chart's styles, or `null`. */
  readonly lineWidth: number | null;
  readonly pointRadius: number | null;
  readonly items: readonly ModelItem[];
}

export interface ModelCategory {
  readonly key: string;
  readonly label: string;
  /** The category's color, for slices. */
  readonly color: Color;
  readonly presence: number;
  readonly focus: number;
  /** 1 if the category is highlighted, which moves its slice outward. */
  readonly highlighted: number;
  /** The category's place before and after the change, or -1 if it isn't in the chart. */
  readonly fromIndex: number;
  readonly toIndex: number;
}

/** A chart's data as it is now, partway through any changes. */
export interface ChartModel {
  readonly xType: ChartXType;
  readonly categories: readonly ModelCategory[];
  readonly categoryCount: Change<number>;
  readonly series: readonly ModelSeries[];
  /** How far apart bars are on a number or time axis. */
  readonly barDistance: number;
}

interface ModelOptions {
  readonly data: Change<ReadChart>;
  readonly kind: Change<ChartKind>;
  readonly colors: Change<ChartColors>;
  readonly highlight: Change<ChartProps["highlight"]>;
  readonly color: Color;
  readonly barDistances: { readonly from: number; readonly to: number };
}

const NO_ERROR: ModelError = { below: 0, above: 0, presence: 0 };

/**
 * Blends a chart's data between how it is before and after a change. Series and categories match
 * up by name, so values move to where they're going, and new ones grow from nothing.
 */
export function getChartModel(options: ModelOptions): ChartModel {
  const { data, kind, colors, highlight, barDistances } = options;
  const { from, to, progress } = data;
  const isPie = isPolar(kind.to) || isPolar(kind.from);
  // A histogram's bars split up or join together when it gets more or fewer of them
  const isRebinned =
    from !== to &&
    to.xType !== "category" &&
    [...from.series, ...to.series].every((series) => series.kind === "bar") &&
    Math.min(barDistances.from, barDistances.to) > 0 &&
    Math.max(barDistances.from, barDistances.to) >
      1.2 * Math.min(barDistances.from, barDistances.to);

  const fromSeriesKeys = from.series.map((series) => series.key);
  const toSeriesKeys = to.series.map((series) => series.key);
  // Data that's given a name along with more series is still the same data
  if (fromSeriesKeys.length === 1 && fromSeriesKeys[0] === "" && !toSeriesKeys.includes("")) {
    fromSeriesKeys[0] = toSeriesKeys[0] ?? "";
  } else if (toSeriesKeys.length === 1 && toSeriesKeys[0] === "" && !fromSeriesKeys.includes("")) {
    toSeriesKeys[0] = fromSeriesKeys[0] ?? "";
  }

  const fromCategoryKeys = new Map(from.categories.map(({ key }, i) => [key, i]));
  const toCategoryKeys = new Map(to.categories.map(({ key }, i) => [key, i]));
  const categoryKeys = mergeKeys([...fromCategoryKeys.keys()], [...toCategoryKeys.keys()]);
  const categoryLabels = categoryKeys.map(
    (key) =>
      (to.categories[toCategoryKeys.get(key) ?? -1] ?? from.categories[fromCategoryKeys.get(key)!])!
        .label,
  );

  const names = {
    series: new Set([...from.series, ...to.series].map(({ name }) => name)),
    categories: new Set(categoryLabels),
  };
  const before = getHighlight(highlight.from, names, data.to.xType);
  const after = getHighlight(highlight.to, names, data.to.xType);
  const getFocus = (test: (highlight: Highlight) => boolean) =>
    lerp(test(before) ? 1 : 0, test(after) ? 1 : 0, highlight.progress);

  const colorProgress = from === to ? colors.progress : progress;
  const getColor = (name: string, fromIndex: number, toIndex: number) => {
    const fromColor = fromIndex < 0 ? null : pickColor(colors.from, name, fromIndex);
    const toColor = toIndex < 0 ? null : pickColor(colors.to, name, toIndex);
    if (fromColor === null || toColor === null) {
      return toColor ?? fromColor ?? options.color;
    }
    return blendColors(fromColor, toColor, colorProgress);
  };

  const categories = categoryKeys.map((key, c): ModelCategory => {
    const label = categoryLabels[c]!;
    const fromIndex = fromCategoryKeys.get(key) ?? -1;
    const toIndex = toCategoryKeys.get(key) ?? -1;
    return {
      key,
      label,
      color: getColor(label, fromIndex, toIndex),
      presence: lerp(fromIndex < 0 ? 0 : 1, toIndex < 0 ? 0 : 1, progress),
      focus: getFocus((h) => h.categories === null || h.categories.has(label)),
      highlighted: getFocus((h) => h.categories?.has(label) ?? false),
      fromIndex,
      toIndex,
    };
  });

  const series = mergeKeys(fromSeriesKeys, toSeriesKeys).map((key): ModelSeries => {
    const fromIndex = fromSeriesKeys.indexOf(key);
    const toIndex = toSeriesKeys.indexOf(key);
    const a = from.series[fromIndex];
    const b = to.series[toIndex];
    const either = (b ?? a)!;

    const name = either.name;
    const defaultColor = getColor(name, fromIndex, toIndex);
    const color =
      a?.color || b?.color
        ? blendColors(
            a?.color ?? (a ? defaultColor : b!.color!),
            b?.color ?? (b ? defaultColor : a!.color!),
            progress,
          )
        : defaultColor;
    const seriesFocus = getFocus((h) => h.series === null || h.series.has(name));

    const fromPoints = a === undefined ? null : [...a.points];
    const toPoints = b === undefined ? null : [...b.points];
    const pairs: Pair[] =
      to.xType === "category"
        ? categoryKeys.map((categoryKey) => ({
            from: getSidePoint(fromPoints, fromCategoryKeys.get(categoryKey)),
            to: getSidePoint(toPoints, toCategoryKeys.get(categoryKey)),
          }))
        : isRebinned && a !== undefined && b !== undefined
          ? pairBins(a.points, b.points, barDistances)
          : pairPoints(fromPoints ?? [], toPoints ?? [], either.kind);
    const xs = pairs.map((pair) => (pair.to ?? pair.from)?.x ?? 0);
    const fromLevels = getLinkedLevels(
      pairs.map((pair) => pair.from),
      to.xType === "category" ? getCategoryPlaces(categories, "fromIndex") : xs,
    );
    const toLevels = getLinkedLevels(
      pairs.map((pair) => pair.to),
      to.xType === "category" ? getCategoryPlaces(categories, "toIndex") : xs,
    );

    const items = pairs.map((pair, i): ModelItem => {
      const point = pair.to ?? pair.from;
      const fromLevel = fromLevels[i]!;
      const toLevel = toLevels[i]!;
      const x =
        to.xType === "category"
          ? i
          : lerp((pair.from ?? point)!.x, (pair.to ?? point)!.x, progress);
      const label = categoryLabels[i] ?? "";
      // Colors can be given by name for a single set of bars too
      const [fromNamed, toNamed] = [colors.from, colors.to].map((side) =>
        to.xType === "category" ? pickNamedColor(side, label) : undefined,
      );
      const base = isPie
        ? categories[i]!.color
        : fromNamed || toNamed
          ? blendColors(fromNamed ?? color, toNamed ?? color, colorProgress)
          : color;
      return {
        x,
        amount: lerp(pair.from?.y ?? 0, pair.to?.y ?? 0, progress),
        level: lerp(fromLevel ?? toLevel ?? 0, toLevel ?? fromLevel ?? 0, progress),
        isLinkedBefore: fromLevel !== null,
        isLinkedAfter: toLevel !== null,
        presence: lerp(hasValue(pair.from) ? 1 : 0, hasValue(pair.to) ? 1 : 0, progress),
        error: blendErrors(toError(pair.from), toError(pair.to), progress),
        color: blendColors(
          pair.from?.color ?? (pair.from ? base : (pair.to?.color ?? base)),
          pair.to?.color ?? (pair.to ? base : (pair.from?.color ?? base)),
          progress,
        ),
        focus:
          seriesFocus *
          (to.xType === "category"
            ? categories[i]!.focus
            : getFocus((h) => h.numbers === null || h.numbers.has((pair.to ?? pair.from)!.x))),
      };
    });

    const blendOverride = (key: "lineWidth" | "pointRadius") => {
      const [before, after] = [a ? a[key] : b![key], b ? b[key] : a![key]];
      return before === null || after === null ? after : lerp(before, after, progress);
    };
    return {
      name,
      color,
      presence: lerp(a ? 1 : 0, b ? 1 : 0, progress),
      isKept: a !== undefined && b !== undefined,
      focus: seriesFocus,
      weights: blendWeights(a, b, progress),
      stackable: lerp(
        (a ? isStackable(a, from) : isStackable(b!, to)) ? 1 : 0,
        (b ? isStackable(b, to) : isStackable(a!, from)) ? 1 : 0,
        progress,
      ),
      lineWidth: blendOverride("lineWidth"),
      pointRadius: blendOverride("pointRadius"),
      items,
    };
  });

  return {
    xType: to.xType,
    categories,
    categoryCount: { from: from.categories.length, to: to.categories.length, progress },
    series,
    barDistance: isRebinned
      ? Math.min(barDistances.from, barDistances.to)
      : lerp(barDistances.from, barDistances.to, progress),
  };
}

/** `undefined` is where a side of a change says nothing about a point, and `y` is null for gaps. */
interface Pair {
  readonly from: ReadPoint | undefined;
  readonly to: ReadPoint | undefined;
}

function getSidePoint(
  points: readonly (ReadPoint | null)[] | null,
  index: number | undefined,
): ReadPoint | undefined {
  if (points === null || index === undefined) {
    return undefined;
  }
  // A category that a series leaves out is a gap in it
  return points[index] ?? { x: index, y: null, error: null, color: null };
}

const hasValue = (point: ReadPoint | undefined) => point !== undefined && point.y !== null;

/**
 * Matches up points on a number or time axis. Points that are the same before and after stay where
 * they are and, if there aren't any, points match up in order.
 */
export function pairPoints(
  from: readonly (ReadPoint | null)[],
  to: readonly (ReadPoint | null)[],
  kind: ChartSeriesKind,
): Pair[] {
  const getKeys = (points: readonly (ReadPoint | null)[]) =>
    getUniqueKeys(
      points.map((point) => (kind === "scatter" ? `${point!.x} ${point!.y}` : String(point!.x))),
    );
  const fromKeys = getKeys(from);
  const toKeys = getKeys(to);
  const fromByKey = new Map(fromKeys.map((key, i) => [key, from[i]!]));
  const toByKey = new Map(toKeys.map((key, i) => [key, to[i]!]));
  if (from === to || toKeys.some((key) => fromByKey.has(key))) {
    const pairs = mergeKeys(fromKeys, toKeys).map((key) => ({
      from: fromByKey.get(key),
      to: toByKey.get(key),
    }));
    // Lines go from left to right through the points of both sides
    return kind === "line" || kind === "area"
      ? pairs.sort((a, b) => (a.to ?? a.from)!.x - (b.to ?? b.from)!.x)
      : pairs;
  }
  return Array.from({ length: Math.max(from.length, to.length) }, (_, i) => ({
    from: from[i] ?? undefined,
    to: to[i] ?? undefined,
  }));
}

/**
 * Matches up bars that are close together on one side of a change with the wider ones that cover
 * the same place on the other, so that a wide bar splits up into bars that start at its height.
 */
export function pairBins(
  from: readonly (ReadPoint | null)[],
  to: readonly (ReadPoint | null)[],
  distances: { readonly from: number; readonly to: number },
): Pair[] {
  const isSplitting = distances.to < distances.from;
  const [narrow, wide] = isSplitting ? [to, from] : [from, to];
  const reach = Math.max(distances.from, distances.to) * 0.51;
  return narrow.flatMap((point): Pair[] => {
    if (point === null) {
      return [];
    }
    let cover: ReadPoint | undefined;
    for (const other of wide) {
      const distance = Math.abs(other!.x - point.x);
      if (distance <= reach && distance < Math.abs((cover?.x ?? Infinity) - point.x)) {
        cover = other!;
      }
    }
    const covered = cover && { ...cover, x: point.x };
    return [isSplitting ? { from: covered, to: point } : { from: point, to: covered }];
  });
}

/**
 * Returns where the middle of each category is on one side of a change, counted in categories. Those
 * that aren't on that side have no width, so they're at the end of the one before them.
 */
function getCategoryPlaces(
  categories: readonly ModelCategory[],
  side: "fromIndex" | "toIndex",
): number[] {
  let end = 0;
  return categories.map(({ [side]: index }) => {
    if (index < 0) {
      return end;
    }
    end = index + 1;
    return index + 0.5;
  });
}

/**
 * Returns where a line is at each point on one side of a change, or `null` where it doesn't go.
 * A point that's only on the other side, between two that the line goes through, starts out on the
 * line between them, so that the line bends as the point is added. `places` are along the x axis.
 */
function getLinkedLevels(
  points: readonly (ReadPoint | undefined)[],
  places: readonly number[],
): (number | null)[] {
  const levels = points.map((point) => point?.y ?? null);
  let previous = -1;
  points.forEach((point, i) => {
    if (point === undefined) {
      return;
    }
    const [start, end] = [levels[previous], levels[i]];
    if (typeof start === "number" && typeof end === "number") {
      for (let between = previous + 1; between < i; between++) {
        const length = places[i]! - places[previous]!;
        const fraction = length > 0 ? (places[between]! - places[previous]!) / length : 0.5;
        levels[between] = lerp(start, end, fraction);
      }
    }
    previous = i;
  });
  return levels;
}

function toError(point: ReadPoint | undefined): ModelError {
  if (point === undefined || point.error === null || point.y === null) {
    return NO_ERROR;
  }
  const error: ChartError = point.error;
  const [below, above] = typeof error === "number" ? [error, error] : error;
  return { below, above, presence: 1 };
}

function blendErrors(from: ModelError, to: ModelError, progress: number): ModelError {
  const [a, b] = [from.presence > 0 ? from : to, to.presence > 0 ? to : from];
  return {
    below: lerp(a.below, b.below, progress),
    above: lerp(a.above, b.above, progress),
    presence: lerp(from.presence, to.presence, progress),
  };
}

function blendWeights(
  from: ReadSeries | undefined,
  to: ReadSeries | undefined,
  progress: number,
): Record<ChartSeriesKind, number> {
  const [a, b] = [(from ?? to)!.kind, (to ?? from)!.kind];
  const getWeight = (kind: ChartSeriesKind) =>
    lerp(a === kind ? 1 : 0, b === kind ? 1 : 0, progress);
  return {
    bar: getWeight("bar"),
    line: getWeight("line"),
    area: getWeight("area"),
    scatter: getWeight("scatter"),
  };
}

function isColorList(colors: ChartColors): colors is readonly Color[] {
  return Array.isArray(colors);
}

function pickNamedColor(colors: ChartColors, name: string): Color | undefined {
  return isColorList(colors) || !Object.hasOwn(colors, name) ? undefined : colors[name];
}

function pickColor(colors: ChartColors, name: string, index: number): Color {
  const list = isColorList(colors) && colors.length > 0 ? colors : DEFAULT_CHART_COLORS;
  return pickNamedColor(colors, name) ?? list[index % list.length]!;
}

/** What a chart highlights, with `null` for each kind of thing that it doesn't highlight any of. */
interface Highlight {
  readonly series: ReadonlySet<string> | null;
  readonly categories: ReadonlySet<string> | null;
  readonly numbers: ReadonlySet<number> | null;
}

function getHighlight(
  highlight: ChartProps["highlight"],
  names: { readonly series: ReadonlySet<string>; readonly categories: ReadonlySet<string> },
  xType: ChartXType,
): Highlight {
  const items: readonly ChartX[] =
    highlight === null ? [] : isList(highlight) ? highlight : [highlight];
  const strings = items.filter((item) => !(item instanceof Date)).map(String);
  const series = strings.filter((name) => names.series.has(name));
  const categories = strings.filter((name) => names.categories.has(name));
  const numbers =
    xType === "category" ? [] : items.filter((item) => typeof item !== "string").map(Number);
  return {
    series: series.length > 0 ? new Set(series) : null,
    categories: categories.length > 0 ? new Set(categories) : null,
    numbers: numbers.length > 0 ? new Set(numbers) : null,
  };
}

function isList(highlight: ChartX | readonly ChartX[]): highlight is readonly ChartX[] {
  return Array.isArray(highlight);
}
