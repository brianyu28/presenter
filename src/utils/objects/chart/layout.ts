import { blend, Weighted } from "../../../computed/weighted";
import { Text } from "../../../objects/Text";
import { countDecimals } from "../../../text/formatNumber";
import { Alignment } from "../../../types/Alignment";
import { Size } from "../../../types/Size";
import { getNoteRoom, isNote, isUprightLine } from "./annotations";
import { createLabel } from "./ChartStyle";
import { getLegendLayout, Insets, LegendLayout } from "./legend";
import { isStackable, ReadChart } from "./readChartData";
import { AxisRange, Extent, getAxisRange, placeInRange, ScaleType } from "./scale";
import { isWholeUtcDay } from "./timeSteps";
import { ChartProps, isPolar } from "./types";
import { getValueWriter } from "./values";

/** How category names fit along an axis. */
export interface CategoryLabels {
  /** The width that names wrap at, or `null` if they don't. */
  readonly width: number | null;
  /** The keys of the categories that there's room to name. */
  readonly shown: ReadonlySet<string>;
}

/** Where everything goes around a chart's plot, when the chart isn't changing. */
export interface ChartLayout {
  readonly legend: LegendLayout;
  /** The space between each side of the chart and the plot. */
  readonly insets: Insets;
  readonly xRange: AxisRange | null;
  readonly yRange: AxisRange;
  readonly categoryLabels: CategoryLabels;
  /** Whether a pie writes values beside names rather than under them, to fit more of them. */
  readonly isPieCompact: boolean;
  /** The room that each name beside a pie takes up. Long ones wrap. */
  readonly pieNames: ReadonlyMap<string, Size>;
  /** Room between the plot and the x axis's labels, for the values of negative bars. */
  readonly xLabelRoom: number;
  /** The smallest distance between bars on a number or time axis. */
  readonly barDistance: number;
}

export function getChartLayout(
  chart: ChartProps,
  data: ReadChart,
  measure: (text: Text) => Size,
): ChartLayout {
  const { fontSize, horizontal: isHorizontal } = chart;
  const legend = getLegendLayout(chart, data, measure);
  const measureLabel = (text: string, props: Partial<Text> = {}) =>
    measure(createLabel(chart, text, props));

  const roomX = chart.width - legend.insets.left - legend.insets.right;
  const roomY = chart.height - legend.insets.top - legend.insets.bottom;
  const gap = fontSize * 0.4;
  const names = data.categories.map(({ label }) => label);
  const namesWidth = Math.max(0, ...names.map((name) => measureLabel(name).width));
  // Long names beside horizontal bars wrap, rather than leaving little room for the chart, but
  // only between words
  const words = names.flatMap((name) => name.split(/\s+/));
  const mostNamesWidth = Math.max(
    chart.width * 0.4,
    ...words.map((word) => Math.ceil(measureLabel(word).width)),
  );
  const hasEndValues = chart.showValues && chart.stacked !== "percent";
  const getEndValuesWidth = () => {
    const write = getValueWriter(chart, false, data);
    const values = data.series.flatMap((series) => series.points.map((point) => point?.y ?? 0));
    return Math.max(0, ...values.map((value) => measureLabel(write(value)).width)) + gap;
  };

  // Names beside horizontal bars, and values past their ends, leave less room for steps
  let stepRoomX = roomX;
  if (isHorizontal && !isPolar(chart.kind)) {
    if (chart.showXLabels && data.xType === "category") {
      stepRoomX -= Math.min(namesWidth, mostNamesWidth) + gap;
    }
    if (hasEndValues) {
      stepRoomX -= getEndValuesWidth();
    }
  }
  // Fewer steps fit on a small axis, and labels take up more room from side to side
  const getSteps = (isAcross: boolean) =>
    Math.min(6, Math.max(2, Math.round((isAcross ? stepRoomX / 4.5 : roomY / 2.4) / fontSize)));

  const { xRange, barDistance } = getXRange(chart, data, getSteps(!isHorizontal));
  const yRange = getYRange(chart, data, getSteps(isHorizontal));
  if (isPolar(chart.kind)) {
    const pieNames = getPieNames(data, roomX * MOST_PIE_NAME_WIDTH, measureLabel);
    return {
      legend,
      insets: legend.insets,
      xRange,
      yRange,
      categoryLabels: { width: null, shown: new Set() },
      isPieCompact: isPieCompact(chart, data, legend, pieNames, measureLabel),
      pieNames,
      xLabelRoom: 0,
      barDistance,
    };
  }

  const getTicksWidth = (range: AxisRange) =>
    Math.max(0, ...range.ticks.map((tick) => measureLabel(tick.label).width));
  const lineHeight = measureLabel("0").height;

  // The titles of the axes, and room for labels that go past the ends of the plot
  const [sideTitle, bottomTitle] = isHorizontal
    ? [chart.xTitle, chart.yTitle]
    : [chart.yTitle, chart.xTitle];
  let top = legend.insets.top + (sideTitle === "" ? 0 : fontSize * 1.6);
  let bottom = legend.insets.bottom + (bottomTitle === "" ? 0 : fontSize * 1.5);
  let left = legend.insets.left;
  let right = legend.insets.right;

  const hasSideLabels = isHorizontal ? chart.showXLabels : chart.showYLabels;
  const hasBottomLabels = isHorizontal ? chart.showYLabels : chart.showXLabels;
  if (hasSideLabels) {
    top += fontSize * 0.5;
  }

  let xLabelRoom = 0;

  // Values are written past the ends of bars, unless they're inside
  if (hasEndValues) {
    if (isHorizontal) {
      right += getEndValuesWidth();
    } else {
      top += fontSize * 1.1;
    }
    const hasNegative = data.series.some(
      ({ kind, points }) => kind === "bar" && points.some((point) => (point?.y ?? 0) < 0),
    );
    if (hasNegative) {
      xLabelRoom = fontSize * (isHorizontal ? 2 : 1.1);
    }
  }

  // Lines that go up the chart have their labels above it
  const lineLabels = chart.annotations.filter((line) => isUprightLine(line, isHorizontal));
  if (lineLabels.length > 0) {
    const labelSize = Math.max(...lineLabels.map((line) => line.fontSize ?? fontSize));
    top += labelSize * 1.2 - (hasSideLabels ? fontSize * 0.4 : 0);
  }

  // Names on the ends of lines go to their right
  if (legend.position === "inline") {
    right += Math.max(...data.series.map(({ name }) => measureLabel(name).width)) + fontSize * 0.6;
  }

  if (isHorizontal) {
    left += xLabelRoom;
  } else {
    bottom += xLabelRoom;
  }

  let nameWidth: number | null = null;
  let every = 1;
  if (isHorizontal) {
    if (hasSideLabels && xRange === null) {
      nameWidth = namesWidth > mostNamesWidth ? mostNamesWidth : null;
      left += Math.min(namesWidth, mostNamesWidth) + gap;
      const slotHeight = (chart.height - top - bottom) / Math.max(1, names.length);
      if (slotHeight < lineHeight * 0.9) {
        every = Math.ceil(lineHeight / slotHeight);
      }
    } else if (hasSideLabels) {
      left += getTicksWidth(xRange!) + gap;
    }
    if (hasBottomLabels) {
      bottom += lineHeight + gap;
      right = Math.max(right, measureLabel(yRange.ticks.at(-1)?.label ?? "").width / 2);
    }
  } else {
    if (hasSideLabels) {
      left += getTicksWidth(yRange) + gap;
    }
    if (hasBottomLabels && xRange === null) {
      const slotWidth = (chart.width - left - right) / Math.max(1, names.length);
      const labelWidth = slotWidth * 0.94;
      let labelHeight = lineHeight;
      if (namesWidth > labelWidth && labelWidth > 0) {
        const words = names.flatMap((name) => name.split(/\s+/));
        const isWrapped =
          names.some((name) => /\s/.test(name.trim())) &&
          Math.max(...words.map((word) => measureLabel(word).width)) <= labelWidth;
        if (isWrapped) {
          nameWidth = labelWidth;
          labelHeight = Math.max(
            ...names.map(
              (name) =>
                measureLabel(name, { width: labelWidth, alignment: Alignment.CENTER }).height,
            ),
          );
        } else {
          // Names that can't fit side by side leave some out, evenly
          every = Math.ceil((namesWidth * 1.1) / slotWidth);
        }
      }
      bottom += labelHeight + gap;
    } else if (hasBottomLabels) {
      bottom += lineHeight + gap;
      const last = xRange!.ticks.at(-1);
      if (last !== undefined) {
        const fromEnd =
          (1 - (last.value - xRange!.min) / (xRange!.max - xRange!.min)) *
          (chart.width - left - right);
        right = Math.max(right, measureLabel(last.label).width / 2 - fromEnd);
      }
    }
  }

  // Notes that point at the highest values need room to be above them
  const plotSize = isHorizontal ? chart.width - left - right : chart.height - top - bottom;
  const noteRooms = chart.annotations.filter(isNote).map((note) => {
    const values =
      typeof note.y === "number"
        ? [note.y]
        : data.series
            .filter(({ name }) => note.series === undefined || name === note.series)
            .flatMap(({ points }) => points)
            .filter(
              (point) =>
                point !== null &&
                (data.xType === "category"
                  ? data.categories[point.x]!.label === String(note.x)
                  : point.x === Number(note.x)),
            )
            .map((point) => point!.y ?? 0);
    const place = Math.max(0, ...values.map((value) => placeInRange(yRange, value)));
    const labelRoom = isHorizontal
      ? measureLabel(note.label ?? "", { fontSize: note.fontSize ?? fontSize }).width +
        fontSize * 1.6
      : getNoteRoom(chart, note);
    return labelRoom - Math.max(0, 1 - place) * plotSize;
  });
  const noteRoom = Math.max(0, ...noteRooms);
  if (isHorizontal) {
    right += noteRoom;
  } else {
    top += noteRoom;
  }

  return {
    legend,
    insets: { left, top, right, bottom },
    xRange,
    yRange,
    categoryLabels: {
      width: nameWidth,
      shown: new Set(data.categories.flatMap(({ key }, i) => (i % every === 0 ? key : []))),
    },
    isPieCompact: false,
    pieNames: new Map(),
    xLabelRoom,
    barDistance,
  };
}

/** The widest that names beside a pie can be before they wrap, as a share of the chart's width. */
const MOST_PIE_NAME_WIDTH = 0.25;

function getPieNames(
  data: ReadChart,
  mostWidth: number,
  measureLabel: (text: string, props?: Partial<Text>) => Size,
): Map<string, Size> {
  return new Map(
    data.categories.map(({ label }) => {
      const size = measureLabel(label);
      // Words stay whole, even if that takes more room
      const words = label.split(/\s+/).map((word) => measureLabel(word).width);
      const wrapWidth = Math.max(mostWidth, ...words.map(Math.ceil));
      if (size.width <= wrapWidth) {
        return [label, size];
      }
      // The narrowest that keeps the same number of lines, so that lines are about as long
      const { height } = measureLabel(label, { width: wrapWidth });
      let [low, high] = [Math.max(...words.map(Math.ceil)), wrapWidth];
      for (let step = 0; step < 8; step++) {
        const width = (low + high) / 2;
        const isTooNarrow = measureLabel(label, { width }).height > height + 1;
        [low, high] = isTooNarrow ? [width, high] : [low, width];
      }
      return [label, Size({ width: high, height })];
    }),
  );
}

/** Whether a pie can be at least as large with values beside names, which takes less height. */
function isPieCompact(
  chart: ChartProps,
  data: ReadChart,
  { insets, position }: LegendLayout,
  names: ReadonlyMap<string, Size>,
  measureLabel: (text: string) => Size,
): boolean {
  if (data.categories.length > 5) {
    return true;
  }
  if (position !== "none" || !chart.showValues) {
    return false;
  }
  const write = getValueWriter(chart, true, data);
  const values = data.categories.map((_, c) => Math.max(0, data.series[0]?.points[c]?.y ?? 0));
  const total = values.reduce((sum, value) => sum + value, 0);
  const sizes = data.categories.map(({ label }, c) => {
    const share = total > 0 ? values[c]! / total : 0;
    const text = write(values[c]!, { series: data.series[0]?.name ?? "", x: label, share });
    return { name: names.get(label)!, value: measureLabel(text) };
  });
  const { fontSize } = chart;
  const roomX = (chart.width - insets.left - insets.right) / 2;
  const roomY = (chart.height - insets.top - insets.bottom) / 2;
  const getRadius = (labels: readonly { width: number; height: number }[]) =>
    Math.min(
      roomX - Math.max(0, ...labels.map(({ width }) => width)),
      roomY - Math.max(0, ...labels.map(({ height }) => height)),
    );
  const beside = sizes.map(({ name, value }) => ({
    width: name.width + value.width + fontSize * 0.35,
    height: Math.max(name.height, value.height),
  }));
  const under = sizes.map(({ name, value }) => ({
    width: Math.max(name.width, value.width),
    height: name.height + value.height,
  }));
  return getRadius(beside) >= getRadius(under);
}

function createExtent(values: readonly number[]): Extent | null {
  let low = Infinity;
  let high = -Infinity;
  let lowPositive = Infinity;
  let isWhole = true;
  for (const value of values) {
    low = Math.min(low, value);
    high = Math.max(high, value);
    if (value > 0) {
      lowPositive = Math.min(lowPositive, value);
    }
    isWhole &&= countDecimals(value) === 0;
  }
  return low > high ? null : { low, high, lowPositive, isWhole };
}

function getXRange(
  chart: ChartProps,
  data: ReadChart,
  steps: number,
): { xRange: AxisRange | null; barDistance: number } {
  if (data.xType === "category") {
    return { xRange: null, barDistance: 0 };
  }
  const getXs = (series: ReadChart["series"]) => [
    ...new Set(series.flatMap(({ points }) => points.map((point) => point!.x))),
  ];
  const xs = getXs(data.series);
  const isUtc = data.xType === "time" && xs.every(isWholeUtcDay);
  let extent = createExtent(xs);
  const firstTime = data.xType === "time" ? (extent?.low ?? null) : null;
  const times = data.xType === "time" ? [...xs].sort((a, b) => a - b) : [];
  const shortestTime =
    times.length > 1 ? Math.min(...times.slice(1).map((x, i) => x - times[i]!)) : null;

  // Bars are as wide as the space between them allows, with room for half of one at each end
  const barXs = getXs(data.series.filter(({ kind }) => kind === "bar")).sort((a, b) => a - b);
  let barDistance = 0;
  if (barXs.length > 0 && extent !== null) {
    const distances = barXs.slice(1).map((x, i) => x - barXs[i]!);
    barDistance = Math.min(...distances);
    if (!Number.isFinite(barDistance)) {
      barDistance = data.xType === "time" ? 86_400_000 : 1;
    }
    extent = {
      ...extent,
      low: Math.min(extent.low, barXs[0]! - barDistance / 2),
      high: Math.max(extent.high, barXs.at(-1)! + barDistance / 2),
    };
  }

  const isScatter = data.series.every(({ kind }) => kind === "scatter");
  const type: ScaleType =
    data.xType === "time" ? "time" : chart.xScale === "log" ? "log" : "linear";
  if (type === "time" && extent !== null && barXs.length === 0) {
    const room = (extent.high - extent.low) * 0.02;
    extent = { ...extent, low: extent.low - room, high: extent.high + room };
  }
  return {
    xRange: getAxisRange({
      type,
      extent,
      min: chart.xMin === null ? null : +chart.xMin,
      max: chart.xMax === null ? null : +chart.xMax,
      step: chart.xStep,
      format: chart.xFormat,
      hasZero: false,
      isRounded: isScatter,
      steps,
      firstTime,
      isUtc,
      shortestTime,
      isPlain: true,
    }),
    barDistance,
  };
}

function getYRange(chart: ChartProps, data: ReadChart, steps: number): AxisRange {
  const isStacked = chart.stacked !== false;
  const isFilled = data.series.some(({ kind }) => kind === "bar" || kind === "area");
  const values: number[] = [];
  const totals = new Map<number, { positive: number; negative: number }>();
  for (const series of data.series) {
    const isInStack = isStacked && isStackable(series, data);
    for (const point of series.points) {
      if (point === null || point.y === null) {
        continue;
      }
      let top = point.y;
      if (isInStack) {
        const total = totals.get(point.x) ?? { positive: 0, negative: 0 };
        const side = point.y >= 0 ? "positive" : "negative";
        total[side] += point.y;
        totals.set(point.x, total);
        top = total[side];
      }
      values.push(top);
      if (point.error !== null) {
        const { error } = point;
        const [below, above] = typeof error === "number" ? [error, error] : error;
        values.push(top - below, top + above);
      }
    }
  }
  // Lines and bands that are marked on the chart are part of it too
  for (const { x, y } of chart.annotations) {
    if (x === undefined && y !== undefined && chart.stacked !== "percent") {
      values.push(...(typeof y === "number" ? [y] : y));
    }
  }

  return getAxisRange({
    type: chart.stacked === "percent" ? "percent" : chart.yScale,
    extent: createExtent(values),
    min: chart.yMin,
    max: chart.yMax,
    step: chart.yStep,
    format: chart.yFormat,
    // Bars need some height on a log axis too, but it never reaches zero
    hasZero: isFilled || (chart.yScale !== "log" && (chart.yZero ?? data.xType === "category")),
    isRounded: true,
    steps,
    firstTime: null,
    isUtc: false,
    shortestTime: null,
    isPlain: false,
  });
}

export function blendInsets<T>(
  layouts: readonly Weighted<T>[],
  getInsets: (layout: T) => Insets,
): Insets {
  const blendSide = (side: keyof Insets) => blend(layouts, (layout) => getInsets(layout)[side]);
  return {
    left: blendSide("left"),
    top: blendSide("top"),
    right: blendSide("right"),
    bottom: blendSide("bottom"),
  };
}
