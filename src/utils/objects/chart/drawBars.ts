import { Anchor } from "../../../types/Anchor";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { CartesianPlot } from "./cartesianPlot";
import { createLabel, createPath, getLabelOpacity, getMarkOpacity } from "./ChartStyle";
import { drawErrorBar, drawValueLabel, getInfo, getX } from "./drawValues";
import { clampUnit, getReadableColor, lerp } from "./math";
import { getBoxPath } from "./shapes";

/** Draws a chart's bars, side by side or stacked. */
export function drawBars(plot: CartesianPlot) {
  const { baseline, endU, endV, scene, startU, startV, toPoint, yAxis } = plot;
  const { getGrowth, getSlot, getTotal, percent, stack, stacks, totals } = plot;
  const { chart, getAmount, inks, model, size } = scene;
  const { fontSize, horizontal: isHorizontal } = chart;
  const showValues = getAmount("showValues");
  const bars: SlideObject[] = [];
  const errorBars: SlideObject[] = [];
  const valueLabels: SlideObject[] = [];
  /** Where each value is drawn, for notes to point at. */
  const tips = model.series.map((series) => new Array<Position | null>(series.items.length));
  /** The middle of each value's bar along the x axis, for lines that turn into bars. */
  const centers = model.series.map((series) => new Array<number>(series.items.length));
  const result = { bars, errorBars, valueLabels, tips, centers };

  const shares = model.series.map(({ weights, presence }) => weights.bar * presence);
  const shareTotal = shares.reduce((sum, share) => sum + share, 0);
  if (shareTotal <= 0) {
    return result;
  }
  // One set of bars looks the same stacked or not
  const barStack = stack * clampUnit(shareTotal - 1);

  /** The outermost bar on each side of each stack, which is the one with round corners. */
  const outermost = new Map<string, number>();
  model.series.forEach((series, s) =>
    series.items.forEach((item, i) => {
      const { value } = stacks[s]![i]!;
      if (shares[s]! > 0 && value !== 0) {
        outermost.set(`${item.x} ${value > 0}`, s);
      }
    }),
  );

  let sharesBefore = 0;
  model.series.forEach((series, s) => {
    const share = shares[s]!;
    const seriesOpacity = clampUnit(series.weights.bar * 3);
    series.items.forEach((item, i) => {
      const slot = getSlot(item);
      const group = slot.size * (1 - clampUnit(chart.barGap));
      const width = lerp((group * share) / shareTotal, group * series.weights.bar, stack);
      const start = lerp(
        slot.center - group / 2 + (group * sharesBefore) / shareTotal,
        slot.center - width / 2,
        stack,
      );
      const center = start + width / 2;
      centers[s]![i] = center;
      const { value, base } = stacks[s]![i]!;
      const growth = getGrowth(slot.center);
      const isNegative = value < 0;

      const place = (amount: number) =>
        lerp(startV, endV, clampUnit(yAxis.place(amount, getTotal(item))));
      const top = lerp(baseline, place(base + value), growth);
      const bottom = lerp(baseline, Math.abs(base) < 1e-9 ? baseline : place(base), growth);
      const tip = toPoint(center, top);
      if (item.presence > 0) {
        tips[s]![i] = tip;
      }
      if (share <= 0 || item.presence <= 0 || width < 0.5) {
        return;
      }

      const isInside = center >= startU - 0.5 && center <= endU + 0.5;
      const spacing = Math.min(chart.barSpacing, width * 0.25);
      const thickness = width - spacing;
      const direction = Math.sign(top - bottom);
      // Bars in a stack have the same space between them
      const isRaised = Math.abs(base) > 1e-9;
      const from = bottom + (isRaised ? direction * Math.min(spacing, Math.abs(top - bottom)) : 0);
      const opacity = getMarkOpacity(chart, item.focus) * seriesOpacity;
      if (isInside && Math.abs(top - from) > 0.25) {
        const isOutermost = outermost.get(`${item.x} ${!isNegative}`) === s;
        const radius = Math.min(
          chart.barRadius * (isOutermost ? 1 : 1 - barStack),
          thickness / 2,
          Math.abs(top - from),
        );
        const [a, b] = [
          toPoint(center - thickness / 2, from),
          toPoint(center + thickness / 2, top),
        ];
        const corners = isHorizontal
          ? top > from
            ? { topRight: radius, bottomRight: radius }
            : { topLeft: radius, bottomLeft: radius }
          : top < from
            ? { topLeft: radius, topRight: radius }
            : { bottomLeft: radius, bottomRight: radius };
        bars.push(
          createPath(
            size,
            getBoxPath(
              Math.min(a.x, b.x),
              Math.min(a.y, b.y),
              Math.max(a.x, b.x),
              Math.max(a.y, b.y),
              corners,
            ),
            { fillColor: item.color, opacity },
          ),
        );
      }
      if (!isInside) {
        return;
      }

      // Error bars grow with their bars, and values are written past them
      let labelV = top;
      const { error } = item;
      if (error.presence > 0) {
        const [low, high] = [base + value - error.below, base + value + error.above].map((end) =>
          lerp(baseline, place(end), growth),
        ) as [number, number];
        errorBars.push(
          drawErrorBar(
            plot,
            center,
            low,
            high,
            Math.min(thickness * 0.5, fontSize * 0.5),
            inks.text,
            error.presence * opacity * growth,
          ),
        );
        labelV = lerp(top, isNegative ? low : high, error.presence);
      }

      const labelOpacity =
        showValues * growth * item.presence * seriesOpacity * getLabelOpacity(chart, item.focus);
      const info = getInfo(plot, series, item, value);
      // Labels that are going fade out before those that are coming fade in
      const besideOpacity = labelOpacity * clampUnit(1 - barStack * 2.5);
      if (besideOpacity > 0.01) {
        const text = scene.writeValue(value, info);
        valueLabels.push(
          drawValueLabel(plot, text, toPoint(center, labelV), isNegative, besideOpacity),
        );
      }
      // Shares are written inside their part of the stack, if they fit
      const insideOpacity = labelOpacity * clampUnit(barStack * percent * 2.5 - 1.5);
      if (insideOpacity > 0.01) {
        const text = scene.writeShare(value, info);
        const label = createLabel(chart, text, {
          ...toPoint(center, (from + top) / 2),
          anchor: Anchor.CENTER,
          color: getReadableColor(item.color),
        });
        const { width: textWidth, height: textHeight } = scene.measure(label);
        const [along, across] = isHorizontal ? [textWidth, textHeight] : [textHeight, textWidth];
        const fit =
          clampUnit((Math.abs(top - from) - along * 0.9) / (along * 0.2)) *
          clampUnit((thickness * 1.1 - across) / (across * 0.1));
        valueLabels.push({ ...label, opacity: insideOpacity * fit });
      }
    });
    sharesBefore += share;
  });

  // Other stacks have their totals written past them
  const totalOpacity = showValues * clampUnit(barStack * 2.5 - 1.5) * clampUnit(1 - percent * 2.5);
  if (totalOpacity > 0.01) {
    const stacked = model.series.filter(({ stackable }) => stackable > 0);
    const itemByX = new Map(stacked.flatMap(({ items }) => items.map((item) => [item.x, item])));
    for (const item of itemByX.values()) {
      const total = totals.get(item.x)!;
      const slot = getSlot(item);
      const growth = getGrowth(slot.center);
      const isNegative = total.positive === 0 && total.negative < 0;
      const v = clampUnit(yAxis.place(isNegative ? total.negative : total.positive, 1));
      const focus = model.xType === "category" ? model.categories[item.x]!.focus : item.focus;
      valueLabels.push(
        drawValueLabel(
          plot,
          scene.writeValue(total.positive + total.negative, {
            series: "",
            x: getX(plot, item),
            share: 1,
          }),
          toPoint(slot.center, lerp(baseline, lerp(startV, endV, v), growth)),
          isNegative,
          totalOpacity * growth * getLabelOpacity(chart, focus),
        ),
      );
    }
  }
  return result;
}
