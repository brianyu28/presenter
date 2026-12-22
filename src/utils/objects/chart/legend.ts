import { Rectangle } from "../../../objects/Rectangle";
import { Text } from "../../../objects/Text";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { createLabel, getInks, getLabelOpacity, getMarkOpacity } from "./ChartStyle";
import { clampUnit, lerp } from "./math";
import { ReadChart } from "./readChartData";
import { ChartProps, isPolar } from "./types";

export type LegendPosition = "top" | "bottom" | "right" | "inline" | "none";

export interface Insets {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const NO_INSETS: Insets = { left: 0, top: 0, right: 0, bottom: 0 };

/** Where a legend goes, when the chart isn't changing. */
export interface LegendLayout {
  readonly position: LegendPosition;
  /** How much room the legend takes up on each side. */
  readonly insets: Insets;
  /** The middle of each entry's left side, by name. */
  readonly places: ReadonlyMap<string, { readonly x: number; readonly y: number }>;
}

export function getLegendPosition(chart: ChartProps, data: ReadChart): LegendPosition {
  const names = data.series.filter((series) => series.name !== "");
  if (isPolar(chart.kind)) {
    // Slices are named beside them, unless there's a legend
    return chart.legend === "auto" || chart.legend === "inline" ? "none" : chart.legend;
  }
  if (names.length === 0) {
    return "none";
  }
  if (chart.legend === "auto") {
    return data.series.length > 1 ? "top" : "none";
  }
  if (chart.legend === "inline") {
    // Only lines have an end to be named at
    const hasLines = names.every(({ kind }) => kind === "line" || kind === "area");
    return hasLines && !chart.horizontal ? "inline" : "top";
  }
  return chart.legend;
}

export function getLegendLayout(
  chart: ChartProps,
  data: ReadChart,
  measure: (text: Text) => Size,
): LegendLayout {
  const position = getLegendPosition(chart, data);
  const names = isPolar(chart.kind)
    ? data.categories.map(({ label }) => label)
    : data.series.map(({ name }) => name).filter((name) => name !== "");
  if (position === "none" || position === "inline" || names.length === 0) {
    return { position, insets: NO_INSETS, places: new Map() };
  }

  const { fontSize, width, height } = chart;
  const rowHeight = fontSize * 1.45;
  const spacing = fontSize * 1.1;
  const widths = names.map(
    (name) => getSwatchSpace(fontSize) + measure(createLabel(chart, name)).width,
  );
  const places = new Map<string, { x: number; y: number }>();

  if (position === "right") {
    const legendWidth = Math.max(...widths);
    const top = isPolar(chart.kind) ? (height - rowHeight * names.length) / 2 : 0;
    names.forEach((name, i) =>
      places.set(name, { x: width - legendWidth, y: top + rowHeight * (i + 0.5) }),
    );
    return { position, insets: { ...NO_INSETS, right: legendWidth + fontSize }, places };
  }

  // Entries wrap onto as many rows as they need
  const rows: { readonly indices: number[]; width: number }[] = [];
  widths.forEach((entryWidth, i) => {
    const row = rows.at(-1);
    if (row === undefined || row.width + spacing + entryWidth > width) {
      rows.push({ indices: [i], width: entryWidth });
    } else {
      row.indices.push(i);
      row.width += spacing + entryWidth;
    }
  });
  const legendHeight = rows.length * rowHeight;
  rows.forEach((row, r) => {
    let x = position === "top" && !isPolar(chart.kind) ? 0 : (width - row.width) / 2;
    const y = (position === "top" ? 0 : height - legendHeight) + rowHeight * (r + 0.5);
    for (const i of row.indices) {
      places.set(names[i]!, { x, y });
      x += widths[i]! + spacing;
    }
  });
  return { position, insets: { ...NO_INSETS, [position]: legendHeight + fontSize * 0.5 }, places };
}

function getSwatchSpace(fontSize: number): number {
  return fontSize * 1.05;
}

export interface LegendEntry {
  readonly name: string;
  readonly color: Color;
  readonly focus: number;
}

/** Draws a legend, partway between two layouts. */
export function drawLegend(
  chart: ChartProps,
  entries: readonly LegendEntry[],
  from: LegendLayout,
  to: LegendLayout,
  progress: number,
): SlideObject[] {
  const inks = getInks(chart);
  const { fontSize } = chart;
  const drawEntries = (layout: LegendLayout, opacity: number): SlideObject[] =>
    entries.flatMap((entry) => {
      const place = layout.places.get(entry.name);
      return place === undefined || opacity <= 0 ? [] : drawEntry(entry, place, opacity);
    });
  const drawEntry = (
    { name, color, focus }: LegendEntry,
    { x, y }: { readonly x: number; readonly y: number },
    opacity: number,
  ): SlideObject[] => {
    const size = fontSize * 0.7;
    return [
      Rectangle({
        x,
        y: y - size / 2,
        width: size,
        height: size,
        cornerRadius: size * 0.2,
        fillColor: color,
        opacity: opacity * getMarkOpacity(chart, focus),
      }),
      createLabel(chart, name, {
        x: x + getSwatchSpace(fontSize),
        y,
        anchor: Anchor.LEFT,
        color: inks.muted,
        opacity: opacity * getLabelOpacity(chart, focus),
      }),
    ];
  };

  if (from === to || progress >= 1) {
    return drawEntries(to, 1);
  }
  if (from.position !== to.position) {
    // One fades out before the other fades in, since they might be in each other's way
    return [
      ...drawEntries(from, clampUnit(1 - 2 * progress)),
      ...drawEntries(to, clampUnit(2 * progress - 1)),
    ];
  }
  return entries.flatMap((entry) => {
    const [a, b] = [from.places.get(entry.name), to.places.get(entry.name)];
    if (a !== undefined && b !== undefined) {
      const place = { x: lerp(a.x, b.x, progress), y: lerp(a.y, b.y, progress) };
      return drawEntry(entry, place, 1);
    }
    const place = a ?? b;
    return place === undefined
      ? []
      : drawEntry(entry, place, a === undefined ? progress : 1 - progress);
  });
}
