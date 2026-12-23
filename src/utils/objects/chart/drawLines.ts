import { blend } from "../../../computed/weighted";
import { Circle } from "../../../objects/Circle";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { CartesianPlot } from "./cartesianPlot";
import { createLabel, createPath, getLabelOpacity, getMarkOpacity } from "./ChartStyle";
import { drawErrorBar, drawValueLabel, getInfo } from "./drawValues";
import { clipLine, getVisibleLine, LinePoint } from "./lines";
import { clampUnit, fadeColor, lerp } from "./math";
import { ModelSeries } from "./model";
import { getLinePath, spreadApart } from "./shapes";

/** How much of `drawn` the last point on a line takes to appear, if the line has points. */
const POINT_GROWTH = 0.08;

/** Draws a chart's lines, areas and points. `barCenters` is where bars turn into them. */
export function drawLines(plot: CartesianPlot, barCenters: readonly (readonly number[])[]) {
  const { baseline, endU, endV, scene, startU, startV, toPoint } = plot;
  const { getGrowth, getItemV, getSlot, getTotal, getV, stack, stacks } = plot;
  const { chart, getAmount, model, size } = scene;
  const { fontSize, horizontal: isHorizontal } = chart;
  const showValues = getAmount("showValues");
  const lines: SlideObject[] = [];
  const errorBars: SlideObject[] = [];
  const valueLabels: SlideObject[] = [];
  /** Where each value is drawn, for notes to point at. */
  const tips = model.series.map((series) => new Array<Position | null>(series.items.length));
  /** Where each line is drawn up to, for its name. */
  const ends = new Map<number, LinePoint>();
  // Lines finish early if any of them has something to show once it's drawn, so that they all match
  const hasMarks = model.series.some((series) => hasMarksOnLine(plot, series, showValues));
  const pointGrowth = hasMarks ? POINT_GROWTH : 0;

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
      progress: model.categoryCount.progress,
      reach: chart.drawn >= 1 ? Infinity : reach,
      hold,
    });
    const lineEnd = visible.parts.at(-1)?.at(-1);
    if (lineEnd !== undefined) {
      ends.set(s, lineEnd);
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
          lines.push(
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
        lines.push(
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
        lines.push(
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
            plot,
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
        const text = scene.writeValue(value, getInfo(plot, series, item, value));
        const label = drawValueLabel(plot, text, toPoint(point.u, labelV), false, labelOpacity);
        const drop = lineWeight * getLabelDrop(plot, s, item.x, point.v);
        const room = 2 * (point.v - labelV) + fontSize * 0.4 + scene.measure(label).height;
        valueLabels.push(drop > 0 ? { ...label, y: label.y + drop * room } : label);
      }
    });
  });
  return { lines, errorBars, valueLabels, tips, ends };
}

/** Whether a series is a line or area that has points, labels or error bars along it. */
function hasMarksOnLine(
  { getSlot, scene }: CartesianPlot,
  series: ModelSeries,
  showValues: number,
): boolean {
  if (series.weights.line + series.weights.area <= 0) {
    return false;
  }
  // Points that are only there before or after a change still need time to grow
  const { from, to } = scene.get("pointRadius");
  const radius = series.pointRadius ?? Math.max(from, to);
  const points = series.items.map((item) => ({ u: getSlot(item).center }));
  return (
    showValues > 0 ||
    (radius > 0 && getPointRoom(points, series, radius) > 0) ||
    series.items.some(({ error }) => error.presence > 0)
  );
}

/**
 * Returns how much of the way under its point a line's value goes, which is where there's more
 * room if another line is just above it.
 */
function getLabelDrop(
  { baseline, getItemV, scene }: CartesianPlot,
  s: number,
  x: number,
  v: number,
): number {
  const { chart, model } = scene;
  if (chart.horizontal) {
    return 0;
  }
  const lineHeight = chart.fontSize * 1.2;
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

/** Names lines at their ends, moved apart so that the names don't overlap. */
export function drawInlineNames(
  { edges, scene }: CartesianPlot,
  lineEnds: ReadonlyMap<number, LinePoint>,
): SlideObject[] {
  const { chart, inks, layouts, model } = scene;
  const { fontSize } = chart;
  const amount = blend(layouts, ({ legend }) => (legend.position === "inline" ? 1 : 0));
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
    edges.top,
    edges.bottom,
  );
  return names.map(({ series, u }, i) =>
    createLabel(chart, series.name, {
      x: Math.min(u, edges.right) + (series.pointRadius ?? chart.pointRadius) + fontSize * 0.3,
      y: places[i]!,
      anchor: Anchor.LEFT,
      color: inks.text,
      opacity: amount * appear * series.presence * getLabelOpacity(chart, series.focus),
    }),
  );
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
