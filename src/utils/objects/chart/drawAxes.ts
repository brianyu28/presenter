import { blend } from "../../../computed/weighted";
import { Line } from "../../../objects/Line";
import { Text } from "../../../objects/Text";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { SlideObject } from "../../../types/SlideObject";
import { CartesianPlot } from "./cartesianPlot";
import { createLabel, getLabelOpacity } from "./ChartStyle";
import { blendInsets, ChartLayout } from "./layout";
import { clampUnit, lerp } from "./math";
import { Axis } from "./scale";

/** Draws the axes' lines, labels and titles. */
export function drawAxes(plot: CartesianPlot): SlideObject[] {
  const { edges, endU, endV, scene, slots, startU, startV, toPoint, xAxis, yAxis } = plot;
  const { chart, get, getAmount, inks, layouts, model, size } = scene;
  const { fontSize, horizontal: isHorizontal } = chart;
  const objects: SlideObject[] = [];

  const showXLabels = getAmount("showXLabels");
  const showYLabels = getAmount("showYLabels");
  const isScatter = model.series.every(({ weights }) => weights.scatter > 0.5);
  const showXGrid = getAmount("showXGrid", (value) => value ?? (xAxis !== null && isScatter));
  const showYGrid = getAmount("showYGrid");

  const drawTicks = (axis: Axis, isX: boolean, gridAmount: number, labelAmount: number) => {
    const [start, end] = isX ? [startU, endU] : [startV, endV];
    const isSide = isX === isHorizontal;
    for (const tick of axis.ticks) {
      const at = lerp(start, end, tick.at);
      const isBase = !isX && tick.isZero;
      const opacity = tick.opacity * (isBase ? 1 : gridAmount);
      if (opacity > 0.01) {
        objects.push(
          Line({
            ...(isSide
              ? { startX: edges.left, startY: at, endX: edges.right, endY: at }
              : { startX: at, startY: edges.top, endX: at, endY: edges.bottom }),
            color: isBase ? inks.axis : inks.grid,
            width: fontSize * (isBase ? 0.05 : 0.035),
            opacity,
          }),
        );
      }
      if (labelAmount * tick.opacity > 0.01) {
        objects.push(drawAxisLabel(plot, tick.label, at, isSide, labelAmount * tick.opacity));
      }
    }
  };
  drawTicks(yAxis, false, showYGrid, showYLabels);
  if (xAxis !== null) {
    drawTicks(xAxis, true, showXGrid, showXLabels);
  } else {
    objects.push(...drawCategoryLabels(plot, showXLabels));
    if (showXGrid > 0.01) {
      for (const { center, size: slotSize } of slots.slice(1)) {
        const at = center - slotSize / 2;
        const [from, to] = [toPoint(at, startV), toPoint(at, endV)];
        objects.push(
          Line({
            startX: from.x,
            startY: from.y,
            endX: to.x,
            endY: to.y,
            color: inks.grid,
            width: fontSize * 0.035,
            opacity: showXGrid,
          }),
        );
      }
    }
  }

  for (const key of ["xTitle", "yTitle"] as const) {
    const { from, to, progress } = get(key);
    const isSide = (key === "xTitle") === isHorizontal;
    const titles =
      from === to
        ? [{ title: to, opacity: 1 }]
        : [
            { title: from, opacity: clampUnit(1 - 2 * progress) },
            { title: to, opacity: clampUnit(2 * progress - 1) },
          ];
    const legendInsets = blendInsets(layouts, ({ legend }) => legend.insets);
    for (const { title, opacity } of titles) {
      if (title !== "" && opacity > 0) {
        objects.push(
          createLabel(chart, title, {
            ...(isSide
              ? { x: legendInsets.left, y: legendInsets.top, anchor: Anchor.TOP_LEFT }
              : {
                  x: (edges.left + edges.right) / 2,
                  y: size.height - legendInsets.bottom,
                  anchor: Anchor.BOTTOM,
                }),
            color: inks.text,
            opacity,
          }),
        );
      }
    }
  }
  return objects;
}

function drawAxisLabel(
  { edges, scene }: CartesianPlot,
  text: string,
  at: number,
  isSide: boolean,
  opacity: number,
  props: Partial<Text> = {},
): Text {
  const { chart, inks, layouts } = scene;
  const xLabelRoom = blend(layouts, (layout) => layout.xLabelRoom);
  const gap = chart.fontSize * 0.4 + (isSide === chart.horizontal ? xLabelRoom : 0);
  return createLabel(chart, text, {
    ...(isSide
      ? { x: edges.left - gap, y: at, anchor: Anchor.RIGHT, alignment: Alignment.RIGHT }
      : { x: at, y: edges.bottom + gap, anchor: Anchor.TOP, alignment: Alignment.CENTER }),
    color: inks.muted,
    opacity,
    ...props,
  });
}

function drawCategoryLabels(plot: CartesianPlot, amount: number): SlideObject[] {
  const { chart, layouts, model } = plot.scene;
  // Names wrap at a width between those of the layouts, if they all wrap
  const widths = layouts.map(({ value: { categoryLabels }, weight }) => ({
    value: categoryLabels.width,
    weight,
  }));
  const width = widths.some(({ value }) => value === null)
    ? widths.at(-1)!.value
    : blend(widths, (value) => value!);
  return model.categories.flatMap((category, c) => {
    const isShown = ({ categoryLabels }: ChartLayout) => categoryLabels.shown.has(category.key);
    const opacity = amount * blend(layouts, (layout) => (isShown(layout) ? 1 : 0));
    return opacity <= 0.01 || category.label === ""
      ? []
      : drawAxisLabel(
          plot,
          category.label,
          plot.slots[c]!.center,
          chart.horizontal,
          opacity * getLabelOpacity(chart, category.focus),
          { width },
        );
  });
}
