import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { NumberFormat } from "../../../types/NumberFormat";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";

/** What a chart draws its data as. Pies and donuts show one set of data. */
export const ChartKind = {
  BAR: "bar",
  LINE: "line",
  AREA: "area",
  SCATTER: "scatter",
  PIE: "pie",
  DONUT: "donut",
} as const;

export type ChartKind = (typeof ChartKind)[keyof typeof ChartKind];

/** What one series of a chart can be drawn as, like a line over bars. */
export type ChartSeriesKind = Exclude<ChartKind, "pie" | "donut">;

/** Where a chart's legend goes. */
export const ChartLegend = {
  AUTO: "auto",
  TOP: "top",
  BOTTOM: "bottom",
  RIGHT: "right",
  INLINE: "inline",
  NONE: "none",
} as const;

export type ChartLegend = (typeof ChartLegend)[keyof typeof ChartLegend];

/** How values are spaced along a chart's number axis. */
export const ChartScale = {
  LINEAR: "linear",
  LOG: "log",
} as const;

export type ChartScale = (typeof ChartScale)[keyof typeof ChartScale];

/** Where a value goes along the x axis: text for a category, or a number or a date. */
export type ChartX = string | number | Date;

/** How far off a value might be, for error bars: the same either way, or `[below, above]`. */
export type ChartError = number | readonly [below: number, above: number];

export interface ChartPoint {
  readonly x: ChartX;
  /** The point's value. `null` leaves a gap, which keeps its place on the x axis. */
  readonly y: number | null;
  readonly error?: ChartError;
  /** A color for just this bar, slice or point. */
  readonly color?: Color;
}

/**
 * A set of data, in whichever form is easiest:
 *
 * - `{ Phones: 42, Laptops: 55 }`, with a value for each category. JavaScript puts names that are
 *   whole numbers, like years, first and in order.
 * - `[42, 55]`, with the names in the chart's `categories`.
 * - `[[1.2, 42], [1.9, 55]]`, with an x and a y for each point.
 * - `[{ x: 1.2, y: 42, error: 3 }]`, for points with an error bar or a color of their own.
 *
 * Text for `x` makes categories, numbers make a number axis, and dates make a time axis.
 */
export type ChartData =
  | Readonly<Record<string, number | null>>
  | readonly (number | null)[]
  | readonly (readonly [x: ChartX, y: number | null])[]
  | readonly ChartPoint[];

/** One of the sets of data in a chart, like one year's sales, drawn in one color. */
export interface ChartSeries {
  /** Names the series in the legend, and matches it up with itself when the chart changes. */
  readonly name: string;
  readonly data: ChartData;
  /** Defaults to the chart's `colors`, in order. */
  readonly color?: Color;
  /** How to draw this series, if not as the chart's `kind`. */
  readonly kind?: ChartSeriesKind;
  /** Defaults to the chart's `lineWidth`. */
  readonly lineWidth?: number;
  /** Defaults to the chart's `pointRadius`. */
  readonly pointRadius?: number;
}

/**
 * Something marked on a chart, which depends on what it's given:
 *
 * - `{ y: 200 }` is a line across the chart, and `{ x: 1.5 }` is one along a number or time axis.
 * - `{ y: [120, 180] }` or `{ x: [from, to] }` is a band.
 * - `{ x: "Apr" }` is a note pointing at a category's value, in `series` if there's more than one.
 *   `{ x: 1.5, y: 40 }` is a note pointing at any spot.
 */
export interface ChartAnnotation {
  readonly x?: ChartX | readonly [from: ChartX, to: ChartX];
  readonly y?: number | readonly [from: number, to: number];
  /** The series whose value a note points at. */
  readonly series?: string;
  readonly label?: string;
  /** The color that the rest are made from. Defaults to the chart's `color`. */
  readonly color?: Color;
  /** The color inside a band, or behind a note's label. */
  readonly backgroundColor?: Color;
  readonly labelColor?: Color;
  /** Defaults to the chart's `fontSize`. */
  readonly fontSize?: number;
  /** Where the label goes along a band, or a line that goes across. */
  readonly labelAlignment?: Alignment;
  /** The width of a line, or of the line from a note to what it points at. */
  readonly lineWidth?: number;
  /** Whether a line is dashed, which it is unless this is `false`. */
  readonly dashed?: boolean;
  /** The edges of a band or note, which has none unless it has a `borderWidth`. */
  readonly borderColor?: Color;
  readonly borderWidth?: number;
  /** How round the corners of a band or note are. */
  readonly cornerRadius?: number;
}

/** What a value label is for, for functions that write them. */
export interface ChartValueInfo {
  /** The name of the value's series, or "" for a total. */
  readonly series: string;
  /** The value's place on the x axis. */
  readonly x: ChartX;
  /** The value's share of its category's total or, in a pie, of the whole pie, from 0 to 1. */
  readonly share: number;
}

/** Writes numbers with a number format like `Text`'s, or with a function. */
export type ChartFormat = NumberFormat | ((value: number) => string);

/** Where things are in a chart as it's drawn, for `overlay` to put objects there. */
export interface ChartPlot {
  /**
   * Returns where something on the x axis is: a category, number or date. It's a position from
   * left to right or, in a horizontal chart, from top to bottom.
   */
  readonly x: (value: ChartX) => number;
  /**
   * Returns where a value on the y axis is. It's a position from top to bottom or, in a horizontal
   * chart, from left to right.
   */
  readonly y: (value: number) => number;
  /** Returns the point at an x and a y, whichever way the chart goes. */
  readonly at: (x: ChartX, y: number) => Position;
  /** The sides of the area that the data is drawn in, which for a pie are the sides of the pie. */
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Colors for a chart's series, or a pie's slices: in order, or by name. */
export type ChartColors = readonly Color[] | Readonly<Record<string, Color>>;

export interface ChartProps {
  /** What the data is drawn as. Defaults to "bar". */
  readonly kind: ChartKind;
  /** The data, for a chart with one set. */
  readonly data: ChartData | null;
  /** The sets of data, for a chart with several. Used instead of `data` if it's given. */
  readonly series: readonly ChartSeries[] | null;
  /**
   * The names of categories, in order, for data that's lists of numbers. For data with names of its
   * own, these are the names to put first.
   */
  readonly categories: readonly string[] | null;
  /**
   * Whether series are stacked on each other, rather than drawn side by side. "percent" stacks each
   * category's shares of its total, on an axis that always goes up to 100%. Lines and points over
   * bars or areas aren't part of their stacks.
   */
  readonly stacked: boolean | "percent";
  /** Whether bars go across, with the x axis down the side. */
  readonly horizontal: boolean;
  /** How much lines bend between points: 0 for straight lines, and 1 for smooth curves. */
  readonly curve: number;

  /**
   * What to draw attention to, dimming everything else: a series, a category, or a list of them. A
   * list with both highlights those series in those categories. Highlighted slices move outward.
   */
  readonly highlight: ChartX | readonly ChartX[] | null;
  /** Lines, bands and notes marked on the chart. */
  readonly annotations: readonly ChartAnnotation[];
  /**
   * Returns objects to draw over the chart, placed with functions that say where values are. They
   * move with the axes. For example,
   * `(plot) => [Circle({ x: plot.x("Apr"), y: plot.y(142), radius: 40 })]`.
   */
  readonly overlay: ((plot: ChartPlot) => SlideObject[]) | null;

  /** Whether to write the value of each bar, point or slice. Stacks show their totals. */
  readonly showValues: boolean;
  /**
   * How to write those values. Defaults to `yFormat`, or percentages for pies and "percent", where
   * a percent format also writes each value's share of its total.
   */
  readonly valueFormat: NumberFormat | ((value: number, info: ChartValueInfo) => string) | null;
  /**
   * Where the legend goes. "auto" shows one at the top of charts with more than one series, and
   * "inline" names lines at their ends.
   */
  readonly legend: ChartLegend;

  /**
   * The x axis is always the one that `x` values and categories are on, and the y axis the one
   * that values are on, including in horizontal charts.
   */
  readonly xTitle: string;
  readonly yTitle: string;
  /** Where a number or time axis starts. `null` fits the data. */
  readonly xMin: number | Date | null;
  readonly xMax: number | Date | null;
  readonly yMin: number | null;
  readonly yMax: number | null;
  /**
   * Whether a y axis that fits the data starts from zero. Bars and areas always do. `null` starts
   * lines and points from zero too, unless their x axis is numbers or dates.
   */
  readonly yZero: boolean | null;
  /** How values are spaced along a number axis. "log" goes up by powers of ten. */
  readonly xScale: ChartScale;
  readonly yScale: ChartScale;
  /**
   * The step between labels on a number axis. On a time axis, it's in milliseconds, and steps of
   * four weeks or longer become whole months or years.
   */
  readonly xStep: number | null;
  readonly yStep: number | null;
  /** How to write labels. Times take a date format, or a function of their milliseconds. */
  readonly xFormat: ChartFormat | Intl.DateTimeFormatOptions | null;
  readonly yFormat: ChartFormat | null;
  /** Whether to draw a line at each step. `null` only does for scatter charts. */
  readonly showXGrid: boolean | null;
  readonly showYGrid: boolean;
  readonly showXLabels: boolean;
  readonly showYLabels: boolean;

  /** The color of titles and values, which the colors below are made from if they're `null`. */
  readonly color: Color;
  /** The color of axis labels and the legend. */
  readonly mutedColor: Color | null;
  readonly gridColor: Color | null;
  /** The color of the line at zero. */
  readonly axisColor: Color | null;
  /** The color behind the chart. Points get an edge in this color, to stand out from lines. */
  readonly backgroundColor: Color | null;
  /** How round the corners of `backgroundColor` are. */
  readonly cornerRadius: number;
  /** Space inside the chart's edges. `null` only leaves some if there's a `backgroundColor`. */
  readonly padding: number | null;
  readonly colors: ChartColors;
  readonly fontFamily: string;
  readonly fontSize: number;
  /** How round the ends of bars are. */
  readonly barRadius: number;
  /** The space between groups of bars, as a share of the space for each group. */
  readonly barGap: number;
  /** Pixels between bars that are side by side or stacked. */
  readonly barSpacing: number;
  readonly lineWidth: number;
  /** The radius of points. Lines with too many points to tell apart leave them out. */
  readonly pointRadius: number;
  /** The color of error bars. `null` is `color` on bars, and the series' own color otherwise. */
  readonly errorColor: Color | null;
  /** How thick error bars are. `null` goes by the font size. */
  readonly errorLineWidth: number | null;
  /** How wide the ends of error bars are. `null` fits them to bars and the font size. */
  readonly errorCapWidth: number | null;
  /** How opaque areas are. */
  readonly areaOpacity: number;
  /** The size of a donut's hole, as a share of its radius. */
  readonly holeSize: number;
  /** Pixels between slices. */
  readonly sliceGap: number;
  /** How far highlighted slices move outward, in pixels. */
  readonly explode: number;
  /** How opaque bars, lines and slices are when something else is highlighted. */
  readonly dimOpacity: number;

  /** How much of the chart is drawn, from 0 to 1. Bars grow, and lines draw from left to right. */
  readonly drawn: number;
  /** How far apart bars and points start to grow: 0 is all together, and 1 is one at a time. */
  readonly stagger: number;

  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** The point of the chart that's at `x` and `y`. */
  readonly anchor: Anchor;
}

/** Colors that are easy to tell apart, including for people who are color blind. */
export const DEFAULT_CHART_COLORS: readonly Color[] = [
  Color("#257de0"),
  Color("#f47230"),
  Color("#00b894"),
  Color("#f2a600"),
  Color("#ee7fac"),
  Color("#008a17"),
  Color("#6a4ce2"),
  Color("#ec4647"),
];

export function isPolar(kind: ChartKind): kind is "pie" | "donut" {
  return kind === "pie" || kind === "donut";
}
