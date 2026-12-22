import { ComputedObject, ComputedObjectContext, defineObject } from "../computed/defineObject";
import { DEFAULT_ANCHOR } from "../types/Anchor";
import { DEFAULT_COLOR } from "../types/Color";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { getBoundingBox } from "../utils/layout/getBoundingBox";
import { ChartScene, GetChange } from "../utils/objects/chart/ChartScene";
import { getInks } from "../utils/objects/chart/ChartStyle";
import { describeChart } from "../utils/objects/chart/describeChart";
import { drawCartesian } from "../utils/objects/chart/drawCartesian";
import { drawPolar } from "../utils/objects/chart/drawPolar";
import { getChartLayout } from "../utils/objects/chart/layout";
import { lerp } from "../utils/objects/chart/math";
import { getChartModel } from "../utils/objects/chart/model";
import { ReadChart, readChartData } from "../utils/objects/chart/readChartData";
import { ChartProps, DEFAULT_CHART_COLORS, isPolar } from "../utils/objects/chart/types";
import { getValueWriter } from "../utils/objects/chart/values";
import { Group } from "./Group";
import { Rectangle } from "./Rectangle";

export type Chart = ComputedObject<ChartProps>;

/**
 * A bar, line, area, scatter, pie or donut chart. For example,
 * `Chart({ data: { Phones: 42, Laptops: 55 } })`, or for several sets of data,
 * `Chart({ kind: "line", series: [{ name: "2025", data: [3, 5] }, { name: "2026", data: [4, 9] }] })`.
 *
 * Any property can be animated. Animating `drawn` from 0 to 1 draws the chart, and animating the
 * data moves each value to its new place, matching up series and categories by name. Changing
 * `kind` turns bars into lines and points, and fades between those and pies.
 */
export const Chart = /* @__PURE__ */ defineObject<ChartProps>({
  type: "Chart",
  defaults: {
    kind: "bar",
    data: null,
    series: null,
    categories: null,
    stacked: false,
    horizontal: false,
    curve: 0,

    highlight: null,
    annotations: [],
    overlay: null,

    showValues: false,
    valueFormat: null,
    legend: "auto",

    xTitle: "",
    yTitle: "",
    xMin: null,
    xMax: null,
    yMin: null,
    yMax: null,
    yZero: null,
    xScale: "linear",
    yScale: "linear",
    xStep: null,
    yStep: null,
    xFormat: null,
    yFormat: null,
    showXGrid: null,
    showYGrid: true,
    showXLabels: true,
    showYLabels: true,

    color: DEFAULT_COLOR,
    mutedColor: null,
    gridColor: null,
    axisColor: null,
    backgroundColor: null,
    cornerRadius: 0,
    padding: null,
    colors: DEFAULT_CHART_COLORS,
    fontFamily: "sans-serif",
    fontSize: 80,
    barRadius: 12,
    barGap: 0.3,
    barSpacing: 8,
    lineWidth: 12,
    pointRadius: 18,
    errorColor: null,
    errorLineWidth: null,
    errorCapWidth: null,
    areaOpacity: 0.3,
    holeSize: 0.55,
    sliceGap: 10,
    explode: 60,
    dimOpacity: 0.25,

    drawn: 1,
    stagger: 0.5,

    x: 0,
    y: 0,
    width: 2400,
    height: 1200,
    anchor: DEFAULT_ANCHOR,
  },
  draw: (chart, ctx) => {
    const size = Size({ width: chart.width, height: chart.height });
    if (!(size.width >= 1) || !(size.height >= 1)) {
      return [];
    }
    const { origin } = getBoundingBox(Position({ x: chart.x, y: chart.y }), chart.anchor, size);
    const background =
      chart.backgroundColor === null
        ? []
        : [
            Rectangle({
              ...size,
              fillColor: chart.backgroundColor,
              cornerRadius: chart.cornerRadius,
            }),
          ];
    return [
      Group([...background, ...drawPadded(chart, size, ctx)], {
        x: origin.x,
        y: origin.y,
        ...size,
      }),
    ];
  },
  describe: describeChart,
});

type Context = ComputedObjectContext<ChartProps>;

/** Properties that change a chart's data, which all blend together. */
const DATA_KEYS = ["data", "series", "categories", "kind"] as const;

/** Properties that change where a chart's axes start and end. */
const RANGE_KEYS = [
  ...DATA_KEYS,
  "stacked",
  "annotations",
  "xMin",
  "xMax",
  "yMin",
  "yMax",
  "yZero",
  "xScale",
  "yScale",
  "xStep",
  "yStep",
  "xFormat",
  "yFormat",
  "horizontal",
] as const;

/** Properties that change where things go around a chart's plot. */
const LAYOUT_KEYS = [
  ...RANGE_KEYS,
  "showValues",
  "valueFormat",
  "legend",
  "xTitle",
  "yTitle",
  "showXLabels",
  "showYLabels",
  "fontFamily",
  "fontSize",
  "width",
  "height",
  "backgroundColor",
  "padding",
] as const;

/** Properties that a chart fades between, since one kind of chart can't turn into the other. */
const FADE_KEYS = [...DATA_KEYS, "horizontal"] as const;

function getPadding({ backgroundColor, fontSize, padding }: ChartProps): number {
  return padding ?? (backgroundColor === null ? 0 : fontSize * 0.75);
}

/** Draws everything in a chart inside its padding. */
function drawPadded(chart: ChartProps, { width, height }: Size, ctx: Context): SlideObject[] {
  const get: GetChange = (key) =>
    ctx.transition(key) ?? { from: chart[key], to: chart[key], progress: 1 };
  const padding = lerp(
    getPadding(getSide(chart, get, "from")),
    getPadding(getSide(chart, get, "to")),
    getProgress(get, LAYOUT_KEYS) ?? 1,
  );
  const size = Size({ width: width - 2 * padding, height: height - 2 * padding });
  if (size.width < 1 || size.height < 1) {
    return [];
  }
  const objects = drawChart(chart, size, ctx, get);
  return padding === 0 ? objects : [Group(objects, { x: padding, y: padding })];
}

function drawChart(chart: ChartProps, size: Size, ctx: Context, get: GetChange): SlideObject[] {
  const progress = getProgress(get, FADE_KEYS);
  if (progress === null) {
    return drawScene(chart, size, ctx, get);
  }

  const [from, to] = [getSide(chart, get, "from"), getSide(chart, get, "to")];
  const isDifferent =
    from.horizontal !== to.horizontal ||
    isPolar(from.kind) !== isPolar(to.kind) ||
    readData(from, ctx).xType !== readData(to, ctx).xType;
  if (!isDifferent) {
    return drawScene(chart, size, ctx, get);
  }
  const drawSide = (side: "from" | "to") => {
    const settled: GetChange = (key) => {
      const change = get(key);
      const value = change[side];
      return (FADE_KEYS as readonly string[]).includes(key)
        ? { from: value, to: value, progress: 1 }
        : change;
    };
    const { data, series, categories, kind, horizontal } = side === "from" ? from : to;
    const props = { ...chart, data, series, categories, kind, horizontal };
    return drawScene(props, size, ctx, settled);
  };
  return [
    Group(drawSide("from"), { opacity: 1 - progress }),
    Group(drawSide("to"), { opacity: progress }),
  ];
}

function drawScene(chart: ChartProps, size: Size, ctx: Context, get: GetChange): SlideObject[] {
  const from = getSide(chart, get, "from");
  const to = getSide(chart, get, "to");
  const fromData = readData(from, ctx);
  const toData = readData(to, ctx);
  const getAmount: ChartScene["getAmount"] = (key, isOn = Boolean) => {
    const change = get(key);
    return lerp(isOn(change.from) ? 1 : 0, isOn(change.to) ? 1 : 0, change.progress);
  };

  const layouts = { from: getLayout(from, fromData, ctx), to: getLayout(to, toData, ctx) };
  const scene: ChartScene = {
    chart,
    size,
    inks: getInks(chart),
    model: getChartModel({
      data: { from: fromData, to: toData, progress: getProgress(get, DATA_KEYS) ?? 1 },
      kind: get("kind"),
      colors: get("colors"),
      highlight: get("highlight"),
      color: chart.color,
      barDistances: { from: layouts.from.barDistance, to: layouts.to.barDistance },
    }),
    layout: {
      ...layouts,
      progress: getProgress(get, LAYOUT_KEYS) ?? 1,
    },
    rangeProgress: getProgress(get, RANGE_KEYS) ?? 1,
    get,
    getAmount,
    measure: ctx.measureText,
    writeValue: getValueWriter(to, false, fromData, toData),
    writeShare: getValueWriter(to, true, fromData, toData),
  };
  return isPolar(to.kind) ? drawPolar(scene) : drawCartesian(scene);
}

/** Returns how far along changes to some properties are, or `null` if none are changing. */
function getProgress(get: GetChange, keys: readonly (keyof ChartProps)[]): number | null {
  const progresses = keys
    .map((key) => get(key))
    .filter(({ from, to }) => from !== to)
    .map(({ progress }) => progress);
  return progresses.length === 0 ? null : Math.max(...progresses);
}

/** Returns the chart as it is before or after the changes to its layout. */
function getSide(chart: ChartProps, get: GetChange, side: "from" | "to"): ChartProps {
  const props: Record<string, unknown> = { ...chart };
  for (const key of LAYOUT_KEYS) {
    props[key] = get(key)[side];
  }
  return props as unknown as ChartProps;
}

function readData(chart: ChartProps, ctx: Context): ReadChart {
  return ctx.memo(
    "data",
    DATA_KEYS.map((key) => chart[key]),
    () => readChartData(chart),
  );
}

function getLayout(chart: ChartProps, data: ReadChart, ctx: Context) {
  return ctx.memo(
    "layout",
    LAYOUT_KEYS.map((key) => chart[key]),
    () => {
      const padding = 2 * getPadding(chart);
      const size = { width: chart.width - padding, height: chart.height - padding };
      return getChartLayout({ ...chart, ...size }, data, ctx.measureText);
    },
  );
}

export {
  type ChartAnnotation,
  type ChartColors,
  type ChartData,
  type ChartError,
  type ChartFormat,
  type ChartKind,
  type ChartPlot,
  type ChartPoint,
  type ChartProps,
  type ChartSeries,
  type ChartSeriesKind,
  type ChartValueInfo,
  type ChartX,
} from "../utils/objects/chart/types";
