import { ComputedObject, ComputedObjectContext, defineObject } from "../computed/defineObject";
import { blend } from "../computed/weighted";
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
import {
  ChartKind,
  ChartLegend,
  ChartProps,
  ChartScale,
  DEFAULT_CHART_COLORS,
  isPolar,
} from "../utils/objects/chart/types";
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
    kind: ChartKind.BAR,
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
    legend: ChartLegend.AUTO,

    xTitle: "",
    yTitle: "",
    xMin: null,
    xMax: null,
    yMin: null,
    yMax: null,
    yZero: null,
    xScale: ChartScale.LINEAR,
    yScale: ChartScale.LINEAR,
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

/** Properties that change where things go in a chart. */
const LAYOUT_KEYS = [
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
  const padding = blend(ctx.layouts(LAYOUT_KEYS, getPadding), (value) => value);
  const size = Size({ width: width - 2 * padding, height: height - 2 * padding });
  if (size.width < 1 || size.height < 1) {
    return [];
  }
  const objects = drawChart(chart, size, ctx);
  return padding === 0 ? objects : [Group(objects, { x: padding, y: padding })];
}

function drawChart(chart: ChartProps, size: Size, ctx: Context): SlideObject[] {
  const sides = ctx.layouts(FADE_KEYS, (props) => props);
  const kinds = sides.map(
    ({ value }) => `${value.horizontal} ${isPolar(value.kind)} ${readData(value, ctx).xType}`,
  );
  if (new Set(kinds).size === 1) {
    return drawScene(chart, size, ctx);
  }
  return sides.map(({ value: { data, series, categories, kind, horizontal }, weight }) =>
    Group(drawScene(chart, size, ctx, { data, series, categories, kind, horizontal }), {
      opacity: weight,
    }),
  );
}

/** Draws what's inside a chart's padding, with some properties `fixed` instead of changing. */
function drawScene(
  chart: ChartProps,
  size: Size,
  ctx: Context,
  fixed: Partial<ChartProps> = {},
): SlideObject[] {
  const props = { ...chart, ...fixed };
  const get: GetChange = (key) =>
    (key in fixed ? null : ctx.transition(key)) ?? {
      from: props[key],
      to: props[key],
      progress: 1,
    };
  const getAmount: ChartScene["getAmount"] = (key, isOn = Boolean) => {
    const change = get(key);
    return lerp(isOn(change.from) ? 1 : 0, isOn(change.to) ? 1 : 0, change.progress);
  };

  const sides = ctx.layouts(
    LAYOUT_KEYS.filter((key) => !(key in fixed)),
    (side) => ({ ...side, ...fixed }),
  );
  const layouts = sides.map(({ value, weight }) => ({ value: getLayout(value, ctx), weight }));
  const [from, to] = [sides[0]!.value, sides.at(-1)!.value];
  const [fromData, toData] = [readData(from, ctx), readData(to, ctx)];
  const dataChanges = DATA_KEYS.map(get).filter((change) => change.from !== change.to);
  const scene: ChartScene = {
    chart: props,
    size,
    inks: getInks(chart),
    model: getChartModel({
      data: {
        from: fromData,
        to: toData,
        progress:
          dataChanges.length === 0 ? 1 : Math.max(...dataChanges.map(({ progress }) => progress)),
      },
      kind: get("kind"),
      colors: get("colors"),
      highlight: get("highlight"),
      color: chart.color,
      barDistances: { from: layouts[0]!.value.barDistance, to: layouts.at(-1)!.value.barDistance },
    }),
    layouts,
    get,
    getAmount,
    measure: ctx.measureText,
    writeValue: getValueWriter(to, false, fromData, toData),
    writeShare: getValueWriter(to, true, fromData, toData),
  };
  return isPolar(to.kind) ? drawPolar(scene) : drawCartesian(scene);
}

function readData(chart: ChartProps, ctx: Context): ReadChart {
  return ctx.memo(
    "data",
    DATA_KEYS.map((key) => chart[key]),
    () => readChartData(chart),
  );
}

function getLayout(chart: ChartProps, ctx: Context) {
  return ctx.memo(
    "layout",
    LAYOUT_KEYS.map((key) => chart[key]),
    () => {
      const padding = 2 * getPadding(chart);
      const size = { width: chart.width - padding, height: chart.height - padding };
      return getChartLayout({ ...chart, ...size }, readData(chart, ctx), ctx.measureText);
    },
  );
}

export {
  type ChartAnnotation,
  type ChartColors,
  type ChartData,
  type ChartError,
  type ChartFormat,
  ChartKind,
  ChartLegend,
  type ChartPlot,
  type ChartPoint,
  type ChartProps,
  ChartScale,
  type ChartSeries,
  type ChartSeriesKind,
  type ChartValueInfo,
  type ChartX,
} from "../utils/objects/chart/types";
