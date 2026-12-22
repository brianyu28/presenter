import { Color } from "../../../types/Color";
import { getUniqueKeys } from "./math";
import { formatDate, isWholeUtcDay } from "./timeSteps";
import {
  ChartData,
  ChartError,
  ChartKind,
  ChartPoint,
  ChartProps,
  ChartSeriesKind,
  ChartX,
  isPolar,
} from "./types";

/** Whether a chart's x axis is categories, numbers or times. */
export type ChartXType = "category" | "number" | "time";

export interface ReadCategory {
  /** What matches the category up with itself when the chart changes. */
  readonly key: string;
  /** The category's name, or "" if it doesn't have one. */
  readonly label: string;
}

export interface ReadPoint {
  /** The point's category, by index, or its number or time in milliseconds. */
  readonly x: number;
  readonly y: number | null;
  readonly error: ChartError | null;
  readonly color: Color | null;
}

export interface ReadSeries {
  readonly key: string;
  readonly name: string;
  readonly kind: ChartSeriesKind;
  readonly color: Color | null;
  readonly lineWidth: number | null;
  readonly pointRadius: number | null;
  /** For categories, a point for each one, or `null` where the series says nothing about it. */
  readonly points: readonly (ReadPoint | null)[];
}

/** A chart's data in one form, whichever form it was given in. */
export interface ReadChart {
  readonly xType: ChartXType;
  readonly categories: readonly ReadCategory[];
  readonly series: readonly ReadSeries[];
}

type ReadChartOptions = Pick<ChartProps, "data" | "series" | "categories" | "kind">;

export function readChartData({ data, series, categories, kind }: ReadChartOptions): ReadChart {
  const given = series ?? (data === null ? [] : [{ name: "", data }]);
  // Pies only have room for one set of data, which is the same pie whatever its name
  const shown = isPolar(kind) ? given.slice(0, 1) : given;
  const names = getUniqueKeys(shown.map((item) => (isPolar(kind) ? "" : item.name)));
  const pointLists = shown.map((item) => getPoints(item.data, categories));
  const xType = getXType(pointLists.flat(), isPolar(kind));

  const toSeries = (index: number, points: readonly (ReadPoint | null)[]): ReadSeries => {
    const item = shown[index]!;
    return {
      key: names[index]!,
      name: item.name,
      kind: getSeriesKind(item.kind, kind),
      color: item.color ?? null,
      lineWidth: item.lineWidth ?? null,
      pointRadius: item.pointRadius ?? null,
      points,
    };
  };

  if (xType !== "category") {
    return {
      xType,
      categories: [],
      series: shown.map((item, index) => {
        // Points that aren't anywhere on the axis can't be drawn
        const points = pointLists[index]!.filter((point) => Number.isFinite(+point.x)).map(
          (point) => toReadPoint(point, +point.x),
        );
        // Lines go from left to right, whatever order their points are in
        const isLine = ["line", "area"].includes(getSeriesKind(item.kind, kind));
        return toSeries(index, isLine ? points.sort((a, b) => a.x - b.x) : points);
      }),
    };
  }

  // Categories are in the order that they first come up, after any that the chart lists itself
  const labels = new Map<string, string>();
  const givenNames = categories ?? [];
  getUniqueKeys(givenNames).forEach((key, i) => labels.set(key, givenNames[i]!));
  const keyLists = pointLists.map((points) => {
    const keys = getUniqueKeys(points.map(({ x }) => getCategoryName(x)));
    keys.forEach((key, i) => {
      if (!labels.has(key)) {
        const point = points[i]!;
        labels.set(key, point[UNNAMED] ? "" : getCategoryName(point.x));
      }
    });
    return keys;
  });
  const categoryKeys = [...labels.keys()];
  return {
    xType,
    categories: categoryKeys.map((key) => ({ key, label: labels.get(key)! })),
    series: shown.map((_, index) => {
      const pointByKey = new Map(
        keyLists[index]!.map((key, i) => [key, pointLists[index]![i]!] as const),
      );
      return toSeries(
        index,
        categoryKeys.map((key, i) => {
          const point = pointByKey.get(key);
          return point === undefined ? null : toReadPoint(point, i);
        }),
      );
    }),
  };
}

export function getSeriesKind(own: ChartSeriesKind | undefined, chart: ChartKind): ChartSeriesKind {
  return own ?? (isPolar(chart) ? "bar" : chart);
}

/**
 * Whether a series is part of the stacks in a stacked chart. Lines and points that are over bars or
 * areas, like a target, are drawn at their own values instead.
 */
export function isStackable(series: ReadSeries, chart: ReadChart): boolean {
  const isFilled = ({ kind }: ReadSeries) => kind === "bar" || kind === "area";
  return isFilled(series) || !chart.series.some(isFilled);
}

/** Marks points from lists of numbers with no categories, which are told apart by their index. */
const UNNAMED = Symbol("unnamed");

type AnyPoint = ChartPoint & { readonly [UNNAMED]?: true };

/** Turns any form of data into points. */
function getPoints(data: ChartData, categories: readonly string[] | null): AnyPoint[] {
  if (!Array.isArray(data)) {
    return Object.entries(data as Readonly<Record<string, number | null>>).map(([x, y]) => ({
      x,
      y,
    }));
  }
  return (data as readonly (number | null | readonly [ChartX, number | null] | ChartPoint)[]).map(
    (item, index): AnyPoint => {
      if (typeof item === "number" || item === null) {
        const name = categories?.[index];
        return name === undefined ? { x: index, y: item, [UNNAMED]: true } : { x: name, y: item };
      }
      return isPair(item) ? { x: item[0], y: item[1] } : item;
    },
  );
}

function isPair(
  item: readonly [ChartX, number | null] | ChartPoint,
): item is readonly [ChartX, number | null] {
  return Array.isArray(item);
}

function getXType(points: readonly AnyPoint[], isPie: boolean): ChartXType {
  if (
    isPie ||
    points.length === 0 ||
    points.some((point) => typeof point.x === "string" || point[UNNAMED])
  ) {
    return "category";
  }
  return points.some(({ x }) => x instanceof Date) ? "time" : "number";
}

function getCategoryName(x: ChartX): string {
  if (x instanceof Date) {
    return formatDate(+x, isWholeUtcDay(+x));
  }
  return String(x);
}

function toReadPoint(point: ChartPoint, x: number): ReadPoint {
  return {
    x,
    // Numbers that aren't numbers, like the average of nothing, are gaps
    y: point.y !== null && Number.isFinite(point.y) ? point.y : null,
    error: [point.error ?? NaN].flat().every(Number.isFinite) ? point.error! : null,
    color: point.color ?? null,
  };
}
