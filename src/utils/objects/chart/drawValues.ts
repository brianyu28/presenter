import { Text } from "../../../objects/Text";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { CartesianPlot } from "./cartesianPlot";
import { createLabel, createPath } from "./ChartStyle";
import { ModelItem, ModelSeries } from "./model";
import { getLinePath } from "./shapes";
import { ChartValueInfo, ChartX } from "./types";

/** Writes a value just past a point, on the side that's further from zero. */
export function drawValueLabel(
  { scene }: CartesianPlot,
  text: string,
  at: Position,
  isNegative: boolean,
  opacity: number,
): Text {
  const { chart, inks } = scene;
  const gap = chart.fontSize * 0.2 * (isNegative ? -1 : 1);
  return createLabel(chart, text, {
    ...(chart.horizontal
      ? { x: at.x + gap, y: at.y, anchor: isNegative ? Anchor.RIGHT : Anchor.LEFT }
      : { x: at.x, y: at.y - gap, anchor: isNegative ? Anchor.TOP : Anchor.BOTTOM }),
    color: inks.text,
    opacity,
  });
}

/** Marks how far off a value might be, from `v0` to `v1`, with a line across each end. */
export function drawErrorBar(
  { scene, toPoint }: CartesianPlot,
  u: number,
  v0: number,
  v1: number,
  defaultCapWidth: number,
  defaultColor: Color,
  opacity: number,
): SlideObject {
  const { chart, size } = scene;
  const capWidth = chart.errorCapWidth ?? defaultCapWidth;
  const segment = (u0: number, from: number, u1: number, to: number) =>
    getLinePath([toPoint(u0, from), toPoint(u1, to)]);
  const cap = (v: number) => segment(u - capWidth / 2, v, u + capWidth / 2, v);
  return createPath(size, `${segment(u, v0, u, v1)} ${cap(v0)} ${cap(v1)}`, {
    strokeColor: chart.errorColor ?? defaultColor,
    strokeWidth: chart.errorLineWidth ?? chart.fontSize * 0.05,
    isRounded: true,
    opacity,
  });
}

/** Returns what a chart's own `valueFormat` function is told about a value. */
export function getInfo(
  plot: CartesianPlot,
  series: ModelSeries,
  item: ModelItem,
  value: number,
): ChartValueInfo {
  const total = plot.getTotal(item);
  return {
    series: series.name,
    x: getX(plot, item),
    share: total > 0 ? Math.abs(value) / total : 0,
  };
}

export function getX({ scene: { model } }: CartesianPlot, item: ModelItem): ChartX {
  return model.xType === "category"
    ? model.categories[item.x]!.label
    : model.xType === "time"
      ? new Date(item.x)
      : item.x;
}
