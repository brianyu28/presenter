import { Circle } from "../../../objects/Circle";
import { Group } from "../../../objects/Group";
import { Line } from "../../../objects/Line";
import { Text } from "../../../objects/Text";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { warnOnce } from "../../core/warnOnce";
import { drawAnnotations } from "./annotations";
import { ChartScene } from "./ChartScene";
import { createLabel, createPath, getLabelOpacity, getMarkOpacity } from "./ChartStyle";
import { blendInsets } from "./layout";
import { drawLegend } from "./legend";
import { clipLine, getVisibleLine, LinePoint } from "./lines";
import { clampUnit, fadeColor, getReadableColor, lerp } from "./math";
import { ModelItem, ModelSeries } from "./model";
import { Axis, getAxis } from "./scale";
import { getBoxPath, getLinePath, spreadApart } from "./shapes";
import { ChartPlot, ChartX } from "./types";

/** How much of `drawn` the last point on a line takes to appear, if the line has points. */
const POINT_GROWTH = 0.08;

interface Slot {
  readonly center: number;
  readonly size: number;
}

/**
 * Draws a bar, line, area or scatter chart, in its own coordinates. Along the x axis, positions are
 * called `u`, and along the y axis `v`, since a horizontal chart swaps which way they go.
 */
export function drawCartesian(scene: ChartScene): SlideObject[] {
  const { chart, size, inks, model, layout, get, getAmount } = scene;
  const { fontSize, horizontal: isHorizontal } = chart;
  const { categories } = model;

  const insets = blendInsets(layout.from.insets, layout.to.insets, layout.progress);
  const plot = {
    left: insets.left,
    top: insets.top,
    right: size.width - insets.right,
    bottom: size.height - insets.bottom,
  };
  const objects: SlideObject[] = drawLegend(
    chart,
    model.series.filter(({ name }) => name !== ""),
    layout.from.legend,
    layout.to.legend,
    layout.progress,
  );
  if (plot.right - plot.left < 1 || plot.bottom - plot.top < 1) {
    return objects;
  }

  // Positions along each axis
  const [startU, endU] = isHorizontal ? [plot.top, plot.bottom] : [plot.left, plot.right];
  const [startV, endV] = isHorizontal ? [plot.left, plot.right] : [plot.bottom, plot.top];
  const toPoint = (u: number, v: number): Position =>
    isHorizontal ? Position({ x: v, y: u }) : Position({ x: u, y: v });
  const yAxis = getAxis(layout.from.yRange, layout.to.yRange, scene.rangeProgress);
  const xAxis =
    layout.from.xRange === null || layout.to.xRange === null
      ? null
      : getAxis(layout.from.xRange, layout.to.xRange, scene.rangeProgress);
  const getV = (value: number, total: number) => lerp(startV, endV, yAxis.place(value, total));
  const baseline = lerp(startV, endV, yAxis.baseline);
  const getU = (x: number) => lerp(startU, endU, xAxis?.place(x, 1) ?? 0);

  const slots = xAxis === null ? getCategorySlots(scene, startU, endU) : [];
  const { barDistance } = model;
  const getSlot = (item: ModelItem): Slot =>
    xAxis === null
      ? slots[item.x]!
      : {
          center: getU(item.x),
          size: Math.abs(getU(item.x + barDistance / 2) - getU(item.x - barDistance / 2)),
        };

  drawAxes();

  // Where each value starts and ends, side by side or stacked
  const stack = getAmount("stacked", (stacked) => stacked !== false);
  const percent = getAmount("stacked", (stacked) => stacked === "percent");
  const totals = new Map<number, { positive: number; negative: number }>();
  const stacks = model.series.map((series) =>
    series.items.map((item) => {
      const amount = stack * series.stackable;
      const value = getValue(series, item, amount);
      const total = totals.get(item.x) ?? { positive: 0, negative: 0 };
      totals.set(item.x, total);
      const side = value < 0 ? "negative" : "positive";
      const base = amount * total[side];
      total[side] += value * series.stackable;
      return { value, base };
    }),
  );
  const getTotal = (item: ModelItem) => {
    const { positive, negative } = totals.get(item.x)!;
    return positive - negative;
  };
  const getItemV = (s: number, i: number, end: "base" | "top") => {
    const { value, base } = stacks[s]![i]!;
    return getV(end === "top" ? base + value : base, getTotal(model.series[s]!.items[i]!));
  };

  // Bars and points grow one after another, and lines are drawn from one end to the other
  const slotCount = Math.max(
    1,
    xAxis === null ? categories.length : Math.max(...model.series.map((s) => s.items.length)),
  );
  const getGrowth = (u: number) => {
    if (chart.drawn >= 1) {
      return 1;
    }
    const stagger = clampUnit(chart.stagger);
    const fraction = clampUnit((u - startU) / (endU - startU) - 0.5 / slotCount);
    const length = 1 - (stagger * (slotCount - 1)) / slotCount;
    return clampUnit((chart.drawn - stagger * fraction) / length);
  };

  const valueLabels: SlideObject[] = [];
  const errorBars: SlideObject[] = [];
  /** Where each value is drawn, for notes to point at. */
  const tips = model.series.map((series) => new Array<Position | null>(series.items.length));
  /** The middle of each value's bar along the x axis, for lines that turn into bars. */
  const barCenters = model.series.map((series) => new Array<number>(series.items.length));
  /** Where each line is drawn up to, for its name. */
  const lineEnds = new Map<number, LinePoint>();
  const showValues = getAmount("showValues");
  // Lines finish early if any of them has something to show once it's drawn, so that they all match
  const pointGrowth = model.series.some(hasMarksOnLine) ? POINT_GROWTH : 0;

  const bars = drawBars();
  const lines = drawLines();
  const annotations = drawAnnotations({
    scene,
    plot,
    isHorizontal,
    getX: (x) => {
      const slot = findSlot(x);
      if (slot === null) {
        return null;
      }
      return xAxis === null
        ? [slot.center - slot.size / 2, slot.center + slot.size / 2]
        : [slot.center, slot.center];
    },
    getY: (y) => getV(y, 1),
    getValuePoint: (x, series) => {
      const s = model.series.findIndex(({ name }) => series === undefined || name === series);
      const i = model.series[s]?.items.findIndex((item) =>
        xAxis === null ? categories[item.x]!.label === String(x) : item.x === +x,
      );
      return i === undefined || i < 0 ? null : (tips[s]![i] ?? null);
    },
  });

  return [
    ...annotations.behind,
    ...objects,
    ...bars,
    ...lines,
    ...errorBars,
    ...valueLabels,
    ...annotations.inFront,
    ...drawInlineNames(),
    ...drawOverlay(),
  ];

  /** Draws the axes' lines, labels and titles. */
  function drawAxes(): void {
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
                ? { startX: plot.left, startY: at, endX: plot.right, endY: at }
                : { startX: at, startY: plot.top, endX: at, endY: plot.bottom }),
              color: isBase ? inks.axis : inks.grid,
              width: fontSize * (isBase ? 0.05 : 0.035),
              opacity,
            }),
          );
        }
        if (labelAmount * tick.opacity > 0.01) {
          objects.push(drawAxisLabel(tick.label, at, isSide, labelAmount * tick.opacity));
        }
      }
    };
    drawTicks(yAxis, false, showYGrid, showYLabels);
    if (xAxis !== null) {
      drawTicks(xAxis, true, showXGrid, showXLabels);
    } else {
      drawCategoryLabels(showXLabels);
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
      const legendInsets = blendInsets(
        layout.from.legend.insets,
        layout.to.legend.insets,
        layout.progress,
      );
      for (const { title, opacity } of titles) {
        if (title !== "" && opacity > 0) {
          objects.push(
            createLabel(chart, title, {
              ...(isSide
                ? { x: legendInsets.left, y: legendInsets.top, anchor: Anchor.TOP_LEFT }
                : {
                    x: (plot.left + plot.right) / 2,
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
  }

  function drawAxisLabel(
    text: string,
    at: number,
    isSide: boolean,
    opacity: number,
    props: Partial<Text> = {},
  ): Text {
    const xLabelRoom = lerp(layout.from.xLabelRoom, layout.to.xLabelRoom, layout.progress);
    const gap = fontSize * 0.4 + (isSide === isHorizontal ? xLabelRoom : 0);
    return createLabel(chart, text, {
      ...(isSide
        ? { x: plot.left - gap, y: at, anchor: Anchor.RIGHT, alignment: Alignment.RIGHT }
        : { x: at, y: plot.bottom + gap, anchor: Anchor.TOP, alignment: Alignment.CENTER }),
      color: inks.muted,
      opacity,
      ...props,
    });
  }

  function drawCategoryLabels(amount: number): void {
    const [before, after] = [layout.from.categoryLabels, layout.to.categoryLabels];
    categories.forEach((category, c) => {
      const isShown = (index: number, every: number) => index >= 0 && index % every === 0;
      const opacity =
        amount *
        lerp(
          isShown(category.fromIndex, before.every) ? 1 : 0,
          isShown(category.toIndex, after.every) ? 1 : 0,
          layout.progress,
        );
      if (opacity > 0.01 && category.label !== "") {
        const width =
          before.width === null || after.width === null
            ? after.width
            : lerp(before.width, after.width, layout.progress);
        objects.push(
          drawAxisLabel(
            category.label,
            slots[c]!.center,
            isHorizontal,
            opacity * getLabelOpacity(chart, category.focus),
            { width },
          ),
        );
      }
    });
  }

  function findSlot(x: ChartX): Slot | null {
    if (xAxis === null) {
      const label = String(x);
      return slots[categories.findIndex((category) => category.label === label)] ?? null;
    }
    return typeof x === "string" ? null : { center: getU(+x), size: 0 };
  }

  /**
   * Returns how much of the way under its point a line's value goes, which is where there's more
   * room if another line is just above it.
   */
  function getLabelDrop(s: number, x: number, v: number): number {
    if (isHorizontal) {
      return 0;
    }
    const lineHeight = fontSize * 1.2;
    let drop = 0;
    model.series.forEach((other, o) => {
      const i = o === s ? -1 : other.items.findIndex((item) => item.x === x);
      if (i >= 0) {
        const distance = v - getItemV(o, i, "top");
        const isAbove = clampUnit(distance / (lineHeight * 0.2) + 0.5);
        const isNear = clampUnit((2 * lineHeight - distance) / (lineHeight * 0.5));
        const lineWeight = clampUnit(other.weights.line + other.weights.area);
        drop = Math.max(drop, isAbove * isNear * lineWeight * other.items[i]!.presence);
      }
    });
    // There has to be room above the axis's labels
    return drop * clampUnit((Math.abs(baseline - v) - lineHeight) / (lineHeight * 0.5));
  }

  function drawValueLabel(text: string, at: Position, isNegative: boolean, opacity: number): Text {
    const gap = fontSize * 0.2 * (isNegative ? -1 : 1);
    return createLabel(chart, text, {
      ...(isHorizontal
        ? { x: at.x + gap, y: at.y, anchor: isNegative ? Anchor.RIGHT : Anchor.LEFT }
        : { x: at.x, y: at.y - gap, anchor: isNegative ? Anchor.TOP : Anchor.BOTTOM }),
      color: inks.text,
      opacity,
    });
  }

  /** Marks how far off a value might be, from `v0` to `v1`, with a line across each end. */
  function drawErrorBar(
    u: number,
    v0: number,
    v1: number,
    defaultCapWidth: number,
    defaultColor: Color,
    opacity: number,
  ): SlideObject {
    const capWidth = chart.errorCapWidth ?? defaultCapWidth;
    const segment = (u0: number, from: number, u1: number, to: number) =>
      getLinePath([toPoint(u0, from), toPoint(u1, to)]);
    const cap = (v: number) => segment(u - capWidth / 2, v, u + capWidth / 2, v);
    return createPath(size, `${segment(u, v0, u, v1)} ${cap(v0)} ${cap(v1)}`, {
      strokeColor: chart.errorColor ?? defaultColor,
      strokeWidth: chart.errorLineWidth ?? fontSize * 0.05,
      isRounded: true,
      opacity,
    });
  }

  function getInfo(series: ModelSeries, item: ModelItem, value: number) {
    const total = getTotal(item);
    return {
      series: series.name,
      x: getX(item),
      share: total > 0 ? Math.abs(value) / total : 0,
    };
  }

  function getX(item: ModelItem): ChartX {
    return model.xType === "category"
      ? categories[item.x]!.label
      : model.xType === "time"
        ? new Date(item.x)
        : item.x;
  }

  function drawBars(): SlideObject[] {
    const result: SlideObject[] = [];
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
        barCenters[s]![i] = center;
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
        const from =
          bottom + (isRaised ? direction * Math.min(spacing, Math.abs(top - bottom)) : 0);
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
          result.push(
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
        const info = getInfo(series, item, value);
        // Labels that are going fade out before those that are coming fade in
        const besideOpacity = labelOpacity * clampUnit(1 - barStack * 2.5);
        if (besideOpacity > 0.01) {
          const text = scene.writeValue(value, info);
          valueLabels.push(
            drawValueLabel(text, toPoint(center, labelV), isNegative, besideOpacity),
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
    const totalOpacity =
      showValues * clampUnit(barStack * 2.5 - 1.5) * clampUnit(1 - percent * 2.5);
    if (totalOpacity > 0.01) {
      const stacked = model.series.filter(({ stackable }) => stackable > 0);
      const itemByX = new Map(stacked.flatMap(({ items }) => items.map((item) => [item.x, item])));
      for (const item of itemByX.values()) {
        const total = totals.get(item.x)!;
        const slot = getSlot(item);
        const growth = getGrowth(slot.center);
        const isNegative = total.positive === 0 && total.negative < 0;
        const v = clampUnit(yAxis.place(isNegative ? total.negative : total.positive, 1));
        const focus = model.xType === "category" ? categories[item.x]!.focus : item.focus;
        valueLabels.push(
          drawValueLabel(
            scene.writeValue(total.positive + total.negative, {
              series: "",
              x: getX(item),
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

  /** Whether a series is a line or area that has points, labels or error bars along it. */
  function hasMarksOnLine(series: ModelSeries): boolean {
    if (series.weights.line + series.weights.area <= 0) {
      return false;
    }
    // Points that are only there before or after a change still need time to grow
    const { from, to } = get("pointRadius");
    const radius = series.pointRadius ?? Math.max(from, to);
    const points = series.items.map((item) => ({ u: getSlot(item).center }));
    return (
      showValues > 0 ||
      (radius > 0 && getPointRoom(points, series, radius) > 0) ||
      series.items.some(({ error }) => error.presence > 0)
    );
  }

  function drawLines(): SlideObject[] {
    const result: SlideObject[] = [];
    model.series.forEach((series, s) => {
      const { line, area, scatter, bar } = series.weights;
      const lineWeight = clampUnit(line + area);
      const pointWeight = clampUnit(lineWeight + scatter);
      if (pointWeight <= 0 || series.presence <= 0 || series.items.length === 0) {
        return;
      }
      // Lines meet the middle of their bars, while bars turn into lines
      const points = series.items.map((item, i) => {
        const { center } = getSlot(item);
        return {
          u: lerp(center, barCenters[s]![i] ?? center, bar),
          v: getItemV(s, i, "top"),
          base: Math.abs(stacks[s]![i]!.base) < 1e-9 ? baseline : getItemV(s, i, "base"),
          isLinkedBefore: item.isLinkedBefore,
          isLinkedAfter: item.isLinkedAfter,
        };
      });
      const [first, last] = [points[0]!.u, points.at(-1)!.u];
      const reach = lerp(first, last, clampUnit(chart.drawn / (1 - pointGrowth)));
      // The parts of a stack that come and go grow from zero instead of being drawn
      const hold = series.isKept ? 0 : stack * series.stackable;
      const visible = getVisibleLine(points, {
        curve: clampUnit(chart.curve),
        progress: getProgress(),
        reach: chart.drawn >= 1 ? Infinity : reach,
        hold,
      });
      const lineEnd = visible.parts.at(-1)?.at(-1);
      if (lineEnd !== undefined) {
        lineEnds.set(s, lineEnd);
      }
      const opacity = getMarkOpacity(chart, series.focus) * lerp(1, series.presence, hold);
      const rangeU = [Math.min(startU, endU), Math.max(startU, endU)] as const;
      const rangeV = [Math.min(startV, endV), Math.max(startV, endV)] as const;
      const limitV = (v: number) => Math.min(rangeV[1], Math.max(rangeV[0], v));

      if (area > 0) {
        for (const part of visible.parts) {
          for (const clipped of clipLine(part, rangeU, [-Infinity, Infinity])) {
            const outline = [
              ...clipped.map(({ u, v }) => toPoint(u, limitV(v))),
              ...clipped.map(({ u, base }) => toPoint(u, limitV(base))).reverse(),
            ];
            result.push(
              createPath(size, `${getLinePath(outline)} Z`, {
                fillColor: fadeColor(series.color, clampUnit(chart.areaOpacity) * area),
                opacity,
              }),
            );
          }
        }
      }
      const lineWidth = (series.lineWidth ?? chart.lineWidth) * lineWeight;
      if (lineWidth > 0) {
        const paths = visible.parts
          .flatMap((part) => clipLine(part, rangeU, rangeV))
          .map((part) => getLinePath(part.map(({ u, v }) => toPoint(u, v))));
        if (paths.length > 0) {
          result.push(
            createPath(size, paths.join(" "), {
              strokeColor: series.color,
              strokeWidth: lineWidth,
              isRounded: true,
              isRoundedLineJoin: true,
              opacity,
            }),
          );
        }
      }

      const baseRadius = series.pointRadius ?? chart.pointRadius;
      const roomForPoints = getPointRoom(points, series, baseRadius);
      points.forEach((point, i) => {
        const item = series.items[i]!;
        const at = toPoint(point.u, point.v);
        const isInside =
          point.u >= rangeU[0] - 1 &&
          point.u <= rangeU[1] + 1 &&
          point.v >= rangeV[0] - 1 &&
          point.v <= rangeV[1] + 1;
        if (item.presence > 0 && bar < 0.5) {
          tips[s]![i] = at;
        }
        if (!isInside || item.presence <= 0) {
          return;
        }
        // Points appear as the line reaches them or, without a line, one after another
        const lineGrowth =
          chart.drawn >= 1
            ? 1
            : clampUnit(
                (chart.drawn - ((point.u - first) / (last - first || 1)) * (1 - pointGrowth)) /
                  Math.max(pointGrowth, 1e-6),
              );
        const linkVisibility = isAlone(points, i) ? item.presence : visible.visibility[i]!;
        const growth = lerp(
          getGrowth(point.u) * item.presence,
          lineGrowth * lerp(linkVisibility, series.presence, hold),
          lineWeight / pointWeight,
        );
        const markOpacity = getMarkOpacity(chart, item.focus);
        const room = isAlone(points, i) ? 1 : lerp(1, roomForPoints, lineWeight);
        const radius = baseRadius * (1 + 0.25 * scatter) * pointWeight * growth * room;
        if (radius > 0.1) {
          result.push(
            Circle({
              x: at.x,
              y: at.y,
              anchor: Anchor.CENTER,
              radius,
              fillColor: item.color,
              strokeColor: chart.backgroundColor ?? Color.TRANSPARENT,
              strokeWidth: chart.backgroundColor === null ? 0 : radius * 0.45,
              opacity: markOpacity,
            }),
          );
        }

        let labelV = point.v + Math.sign(endV - startV) * baseRadius * (isHorizontal ? 1 : 0.8);
        const { error } = item;
        if (error.presence > 0) {
          const { value, base } = stacks[s]![i]!;
          const total = getTotal(item);
          const [low, high] = [base + value - error.below, base + value + error.above].map((end) =>
            limitV(lerp(point.v, getV(end, total), growth)),
          ) as [number, number];
          errorBars.push(
            drawErrorBar(
              point.u,
              low,
              high,
              fontSize * 0.4,
              item.color,
              error.presence * pointWeight * growth * markOpacity,
            ),
          );
          labelV = lerp(labelV, high, error.presence);
        }
        const labelOpacity = showValues * pointWeight * growth * getLabelOpacity(chart, item.focus);
        if (labelOpacity > 0.01) {
          const { value } = stacks[s]![i]!;
          const text = scene.writeValue(value, getInfo(series, item, value));
          const label = drawValueLabel(text, toPoint(point.u, labelV), false, labelOpacity);
          const drop = lineWeight * getLabelDrop(s, item.x, point.v);
          const room = 2 * (point.v - labelV) + fontSize * 0.4 + scene.measure(label).height;
          valueLabels.push(drop > 0 ? { ...label, y: label.y + drop * room } : label);
        }
      });
    });
    return result;
  }

  /** How far along changes to the data are. */
  function getProgress(): number {
    return model.categoryCount.progress;
  }

  /** Names lines at their ends, moved apart so that the names don't overlap. */
  function drawInlineNames(): SlideObject[] {
    const isInline = (position: string) => (position === "inline" ? 1 : 0);
    const amount = lerp(
      isInline(layout.from.legend.position),
      isInline(layout.to.legend.position),
      layout.progress,
    );
    if (amount <= 0) {
      return [];
    }
    // Names go along with the ends of their lines as they're drawn
    const names = model.series.flatMap((series, s) => {
      const end = lineEnds.get(s);
      return end === undefined || series.name === "" ? [] : [{ series, u: end.u, v: end.v }];
    });
    const appear = clampUnit(chart.drawn * 8);
    const places = spreadApart(
      names.map(({ v }) => v),
      fontSize * 1.15,
      plot.top,
      plot.bottom,
    );
    return names.map(({ series, u }, i) =>
      createLabel(chart, series.name, {
        x: Math.min(u, plot.right) + (series.pointRadius ?? chart.pointRadius) + fontSize * 0.3,
        y: places[i]!,
        anchor: Anchor.LEFT,
        color: inks.text,
        opacity: amount * appear * series.presence * getLabelOpacity(chart, series.focus),
      }),
    );
  }

  function drawOverlay(): SlideObject[] {
    const change = get("overlay");
    const place = (x: ChartX): number => {
      const slot = findSlot(x);
      if (slot === null) {
        warnOnce(`A chart's overlay asked for "${String(x)}", which isn't on its x axis.`);
      }
      return slot?.center ?? (startU + endU) / 2;
    };
    const plotInfo: ChartPlot = {
      ...plot,
      x: place,
      y: (y) => getV(y, 1),
      at: (x, y) => toPoint(place(x), getV(y, 1)),
    };
    return drawChangingOverlay(change, plotInfo);
  }
}

/** Draws a chart's overlay, fading between two if it's changing. */
export function drawChangingOverlay(
  {
    from,
    to,
    progress,
  }: {
    readonly from: ((plot: ChartPlot) => SlideObject[]) | null;
    readonly to: ((plot: ChartPlot) => SlideObject[]) | null;
    readonly progress: number;
  },
  plot: ChartPlot,
): SlideObject[] {
  if (from === to) {
    return to?.(plot) ?? [];
  }
  return [
    Group(from?.(plot) ?? [], { opacity: 1 - progress }),
    Group(to?.(plot) ?? [], { opacity: progress }),
  ];
}

/**
 * Returns the value to draw for an item. Bars grow from zero as they're added. Lines are at the
 * value from the start, and are drawn out to it, except for new parts of a stack.
 */
function getValue(series: ModelSeries, item: ModelItem, stack: number): number {
  const lineLevel = series.isKept ? item.level : lerp(item.level, item.amount, stack);
  return lerp(lineLevel, item.amount, series.weights.bar);
}

/** Whether nothing links a point to the ones beside it, before or after a change. */
function isAlone(
  points: readonly { readonly isLinkedBefore: boolean; readonly isLinkedAfter: boolean }[],
  index: number,
): boolean {
  const neighbors = [points[index - 1], points[index + 1]];
  return !neighbors.some((other) => other?.isLinkedBefore || other?.isLinkedAfter);
}

/** Returns how big points on a line are, which shrink away where they'd run into each other. */
function getPointRoom(
  points: readonly Pick<LinePoint, "u">[],
  series: ModelSeries,
  radius: number,
): number {
  if (series.pointRadius !== null || points.length < 2 || radius <= 0) {
    return 1;
  }
  const spacing = Math.abs(points.at(-1)!.u - points[0]!.u) / (points.length - 1);
  return clampUnit((spacing / (radius * 2) - 1.2) / 1.2);
}

/**
 * Returns the part of the x axis that each category takes up. Categories slide to their new places
 * when they're reordered, and grow or shrink where they're added or removed.
 */
function getCategorySlots(
  { model: { categories, categoryCount } }: ChartScene,
  start: number,
  end: number,
): Slot[] {
  const getSide = (count: number, key: "fromIndex" | "toIndex") => {
    const slotSize = count > 0 ? (end - start) / count : 0;
    let after = start;
    return categories.map((category) => {
      const index = category[key];
      if (index < 0) {
        // Missing categories take up no space, after the one before them
        return { start: after, size: 0 };
      }
      after = start + (index + 1) * slotSize;
      return { start: start + index * slotSize, size: slotSize };
    });
  };
  const before = getSide(categoryCount.from, "fromIndex");
  const after = getSide(categoryCount.to, "toIndex");
  return categories.map((_, c) => {
    const slotStart = lerp(before[c]!.start, after[c]!.start, categoryCount.progress);
    const size = lerp(before[c]!.size, after[c]!.size, categoryCount.progress);
    return { center: slotStart + size / 2, size };
  });
}
