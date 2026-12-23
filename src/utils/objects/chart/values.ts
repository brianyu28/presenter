import { formatNumber, getWrittenDecimals } from "../../../text/formatNumber";
import { NumberFormat } from "../../../types/NumberFormat";
import { ReadChart } from "./readChartData";
import { ChartProps, ChartValueInfo } from "./types";

const NO_INFO: ChartValueInfo = { series: "", x: "", share: 1 };

/** Returns the most decimal places that any value in a chart is written with. */
export function getValueDecimals(data: ReadChart): number {
  return Math.max(
    0,
    ...data.series.flatMap(({ points }) =>
      points.map((point) => (point?.y == null ? 0 : getWrittenDecimals(point.y))),
    ),
  );
}

/**
 * Returns the function that writes a chart's values or, if `isShare`, that writes them as parts of a
 * whole, which are percentages unless the chart has another format for its values. While values
 * change, they're rounded to as many decimal places as the chart's data has.
 */
export function getValueWriter(
  chart: Pick<ChartProps, "valueFormat" | "yFormat">,
  isShare: boolean,
  ...data: readonly ReadChart[]
): (value: number, info?: ChartValueInfo) => string {
  const { valueFormat } = chart;
  if (isShare && (valueFormat === null || isPercentFormat(valueFormat))) {
    const format = valueFormat ?? { style: "percent", maximumFractionDigits: 0 };
    return (_, { share } = NO_INFO) => formatNumber(share, format);
  }
  const decimals = Math.max(0, ...data.map(getValueDecimals));
  const round = (value: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;
  if (typeof valueFormat === "function") {
    return (value, info = NO_INFO) => valueFormat(round(value), info);
  }
  const format = valueFormat ?? chart.yFormat;
  return typeof format === "function"
    ? (value) => format(round(value))
    : (value) => formatNumber(value, format, decimals);
}

function isPercentFormat(format: ChartProps["valueFormat"]): format is NumberFormat {
  return typeof format === "object" && format !== null && format.style === "percent";
}
