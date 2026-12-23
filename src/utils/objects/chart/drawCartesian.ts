import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { warnOnce } from "../../core/warnOnce";
import { drawAnnotations, drawChangingOverlay } from "./annotations";
import { getCartesianPlot } from "./cartesianPlot";
import { ChartScene } from "./ChartScene";
import { drawAxes } from "./drawAxes";
import { drawBars } from "./drawBars";
import { drawInlineNames, drawLines } from "./drawLines";
import { blendInsets } from "./layout";
import { drawLegend } from "./legend";
import { ChartX } from "./types";

/** Draws a bar, line, area or scatter chart, in its own coordinates. */
export function drawCartesian(scene: ChartScene): SlideObject[] {
  const { chart, size, model, layouts, get } = scene;
  const insets = blendInsets(layouts, (layout) => layout.insets);
  const edges = {
    left: insets.left,
    top: insets.top,
    right: size.width - insets.right,
    bottom: size.height - insets.bottom,
  };
  const legend = drawLegend(
    chart,
    model.series.filter(({ name }) => name !== ""),
    layouts.map(({ value, weight }) => ({ value: value.legend, weight })),
  );
  if (edges.right - edges.left < 1 || edges.bottom - edges.top < 1) {
    return legend;
  }

  const plot = getCartesianPlot(scene, edges);
  const { endU, findSlot, getV, startU, toPoint, xAxis } = plot;
  const bars = drawBars(plot);
  const lines = drawLines(plot, bars.centers);
  const annotations = drawAnnotations({
    scene,
    plot: edges,
    isHorizontal: chart.horizontal,
    getX: (x) => {
      const slot = findSlot(x);
      return slot && [slot.center - slot.size / 2, slot.center + slot.size / 2];
    },
    getY: (y) => getV(y, 1),
    getValuePoint: (x, series) => {
      const s = model.series.findIndex(({ name }) => series === undefined || name === series);
      const i = model.series[s]?.items.findIndex((item) =>
        xAxis === null ? model.categories[item.x]!.label === String(x) : item.x === +x,
      );
      return i === undefined ? null : (lines.tips[s]![i] ?? bars.tips[s]![i] ?? null);
    },
  });

  const placeX = (x: ChartX): number => {
    const slot = findSlot(x);
    if (slot === null) {
      warnOnce(`A chart's overlay asked for "${String(x)}", which isn't on its x axis.`);
    }
    return slot?.center ?? (startU + endU) / 2;
  };
  const overlay = drawChangingOverlay(get("overlay"), {
    ...edges,
    x: placeX,
    y: (y) => getV(y, 1),
    at: (x, y): Position => toPoint(placeX(x), getV(y, 1)),
  });

  return [
    ...annotations.behind,
    ...legend,
    ...drawAxes(plot),
    ...bars.bars,
    ...lines.lines,
    ...bars.errorBars,
    ...lines.errorBars,
    ...bars.valueLabels,
    ...lines.valueLabels,
    ...annotations.inFront,
    ...drawInlineNames(plot, lines.ends),
    ...overlay,
  ];
}
