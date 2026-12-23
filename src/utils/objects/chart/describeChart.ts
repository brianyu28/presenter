import { formatNumber } from "../../../text/formatNumber";
import { ReadChart, readChartData, ReadSeries } from "./readChartData";
import { formatDate, isWholeUtcDay } from "./timeSteps";
import { ChartKind, ChartProps, isPolar } from "./types";
import { getValueWriter } from "./values";

/** Longer lists of values than this are summed up instead. */
const MAX_LISTED = 24;

const KIND_NAMES: Readonly<Record<ChartKind, string>> = {
  bar: "bar chart",
  line: "line chart",
  area: "area chart",
  scatter: "scatter chart",
  pie: "pie chart",
  donut: "donut chart",
};

/** Returns what a chart shows as text, for people who can't see it. */
export function describeChart(chart: ChartProps): string {
  const data = readChartData(chart);
  const isStacked = chart.stacked !== false && data.series.length > 1;
  const name = `${isStacked ? "stacked " : ""}${KIND_NAMES[chart.kind]}`;
  const titles =
    isPolar(chart.kind) || (chart.xTitle === "" && chart.yTitle === "")
      ? ""
      : ` of ${[chart.yTitle, chart.xTitle].filter((title) => title !== "").join(" by ")}`;
  const sentences = [
    `${name.charAt(0).toUpperCase()}${name.slice(1)}${titles}`,
    ...data.series.map((series) => {
      const values = describeValues(chart, data, series);
      return series.name === "" ? values : `${series.name}: ${values}`;
    }),
    ...chart.annotations.flatMap(({ label, y }) =>
      label === undefined || label === ""
        ? []
        : [typeof y === "number" ? `${label}: ${getYWriter(chart, data)(y)}` : label],
    ),
  ];
  return sentences
    .filter((sentence) => sentence !== "")
    .map((sentence) => (/[.!?]$/.test(sentence) ? sentence : `${sentence}.`))
    .join(" ");
}

/** Writes values as they are, even where the chart shows shares. */
function getYWriter(chart: ChartProps, data: ReadChart): (value: number) => string {
  return getValueWriter({ yFormat: chart.yFormat, valueFormat: null }, false, data);
}

function describeValues(chart: ChartProps, data: ReadChart, series: ReadSeries): string {
  const write = getYWriter(chart, data);
  const points = series.points.flatMap((point) =>
    point === null || point.y === null ? [] : [{ x: point.x, y: point.y }],
  );
  const total = points.reduce((sum, { y }) => sum + Math.max(0, y), 0);
  const isUtc = points.every(({ x }) => isWholeUtcDay(x));
  const writeX = (x: number) =>
    data.xType === "category"
      ? data.categories[x]!.label
      : data.xType === "time"
        ? formatDate(x, isUtc)
        : formatNumber(x, { useGrouping: false });

  if (points.length === 0) {
    return "no data";
  }
  if (points.length <= MAX_LISTED) {
    return points
      .map(({ x, y }) => {
        const share =
          isPolar(chart.kind) && total > 0
            ? ` (${formatNumber(y / total, { style: "percent", maximumFractionDigits: 0 })})`
            : "";
        const label = writeX(x);
        return `${label === "" ? "" : `${label}: `}${write(y)}${share}`;
      })
      .join(", ");
  }
  const lowest = points.reduce((a, b) => (b.y < a.y ? b : a));
  const highest = points.reduce((a, b) => (b.y > a.y ? b : a));
  const [first, last] = [points[0]!, points.at(-1)!];
  return (
    `${points.length} values, from ${write(first.y)} at ${writeX(first.x)} to ${write(last.y)} ` +
    `at ${writeX(last.x)}, lowest ${write(lowest.y)} at ${writeX(lowest.x)}, ` +
    `highest ${write(highest.y)} at ${writeX(highest.x)}`
  );
}
