import { blend } from "../../../computed/weighted";
import { Line } from "../../../objects/Line";
import { Text } from "../../../objects/Text";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { drawChangingOverlay } from "./annotations";
import { ChartScene } from "./ChartScene";
import { createLabel, createPath, getLabelOpacity, getMarkOpacity } from "./ChartStyle";
import { blendInsets } from "./layout";
import { drawLegend } from "./legend";
import { clampUnit, lerp } from "./math";
import {
  getAngleOutside,
  getLineEnd,
  LABEL_GAP,
  placeSliceLabels,
  type SliceLabel,
} from "./pieLabels";
import { getSlicePath } from "./shapes";

/** Slices thinner than this, in radians, don't have room for a label. */
const THINNEST_LABELLED = 0.03;

/** The smallest that a pie's radius can be, as a share of the shorter side of the room it has. */
const SMALLEST_RADIUS = 0.25;

/** Draws a pie or a donut in the chart's own coordinates, with a slice for each category. */
export function drawPolar(scene: ChartScene): SlideObject[] {
  const { chart, size, inks, model, layouts, get, getAmount, measure } = scene;
  const { fontSize } = chart;
  const { categories } = model;
  const objects: SlideObject[] = drawLegend(
    chart,
    categories.map(({ label, color, focus }) => ({ name: label, color, focus })),
    layouts.map(({ value, weight }) => ({ value: value.legend, weight })),
  );

  const insets = blendInsets(layouts, (layout) => layout.insets);
  const width = size.width - insets.left - insets.right;
  const height = size.height - insets.top - insets.bottom;
  const centerX = insets.left + width / 2;
  const centerY = insets.top + height / 2;

  const series = model.series[0];
  const values = categories.map((_, c) => Math.max(0, series?.items[c]?.amount ?? 0));
  const total = values.reduce((sum, value) => sum + value, 0);
  const texts = values.map((value, c) =>
    scene.writeShare(value, {
      series: series?.name ?? "",
      x: categories[c]!.label,
      share: total > 0 ? value / total : 0,
    }),
  );

  // Slices are named beside them unless there's a legend, with their values under their names
  const nameAmount = blend(layouts, ({ legend }) => (legend.position === "none" ? 1 : 0));
  const valueAmount = getAmount("showValues");
  const lineHeight = fontSize * 1.15;
  const isBoth = nameAmount * valueAmount;
  const compact = blend(layouts, ({ isPieCompact }) => (isPieCompact ? 1 : 0));
  const nameSizes = categories.map(
    ({ label }) =>
      layouts.flatMap(({ value }) => value.pieNames.get(label) ?? []).at(-1) ??
      measure(createLabel(chart, label)),
  );
  const valueWidths = texts.map((text) => measure(createLabel(chart, text)).width);
  const gapWidth = fontSize * 0.35;
  const labelWidths = categories.map((_, c) => {
    const [name, value] = [nameAmount * nameSizes[c]!.width, valueAmount * valueWidths[c]!];
    return lerp(Math.max(name, value), name + value + gapWidth * isBoth, compact);
  });
  const labelHeights = nameSizes.map((name) =>
    lerp(
      nameAmount * name.height + valueAmount * lineHeight,
      Math.max(nameAmount * name.height, valueAmount * lineHeight),
      compact,
    ),
  );
  const labelHeight = Math.max(
    0,
    ...categories.map(({ presence }, c) => presence * labelHeights[c]!),
  );
  const labelWidth = Math.max(
    0,
    ...categories.map(({ presence }, c) => presence * labelWidths[c]!),
  );
  const labelSpace = clampUnit(nameAmount + valueAmount);
  // Long labels beside a small pie would leave no room for it, so they go past the chart's sides
  const radius = Math.max(
    0,
    Math.min(width, height) * SMALLEST_RADIUS,
    Math.min(
      width / 2 - labelWidth - labelSpace * LABEL_GAP * fontSize,
      height / 2 - labelHeight - labelSpace * LABEL_GAP * fontSize,
    ) - chart.explode,
  );
  const drawOverlay = () =>
    drawChangingOverlay(get("overlay"), {
      left: centerX - radius,
      top: centerY - radius,
      right: centerX + radius,
      bottom: centerY + radius,
      x: () => centerX,
      y: () => centerY,
      at: () => Position({ x: centerX, y: centerY }),
    });
  if (total <= 0 || radius < 1) {
    return [...objects, ...drawOverlay()];
  }

  const hole = getAmount("kind", (kind) => kind === "donut") * clampUnit(chart.holeSize);
  const labels: (SliceLabel & {
    readonly c: number;
    readonly middle: number;
    readonly out: number;
    readonly opacity: number;
  })[] = [];
  let end = 0;
  categories.forEach((category, c) => {
    const angle = (values[c]! / total) * Math.PI * 2 * clampUnit(chart.drawn);
    const start = end;
    end += angle;
    if (angle <= 1e-4) {
      return;
    }
    const middle = start + angle / 2;
    const out = chart.explode * category.highlighted;
    const item = series!.items[c]!;
    // Every slice is drawn, even if the gaps around it are as wide as it is
    const gap = Math.min(chart.sliceGap, angle * radius * 0.5);
    const isOnly = angle >= Math.PI * 2 - 1e-6;
    const path = getSlicePath(
      centerX + (isOnly ? 0 : out * Math.sin(middle)),
      centerY - (isOnly ? 0 : out * Math.cos(middle)),
      radius * hole,
      radius,
      start,
      end,
      gap,
    );
    if (path !== null) {
      objects.push(
        createPath(size, path, {
          fillColor: item.color,
          opacity: getMarkOpacity(chart, item.focus),
        }),
      );
    }
    const fit = clampUnit((angle - THINNEST_LABELLED / 2) / (THINNEST_LABELLED / 2));
    if (labelSpace > 0 && fit > 0) {
      labels.push({
        c,
        start,
        end,
        middle,
        width: labelWidths[c]!,
        height: labelHeights[c]!,
        distance: radius + out + fontSize * LABEL_GAP,
        spare: fontSize * 0.6,
        presence: fit * category.presence,
        out,
        opacity: fit * category.presence * getLabelOpacity(chart, item.focus),
      });
    }
  });

  const places = placeSliceLabels(labels, fontSize * 0.1);
  labels.forEach((label, i) => {
    const place = places[i]!;
    const { c, middle, out } = label;
    const past = getAngleOutside(label, place) * radius;
    // Until the pie is nearly drawn, there's only room for labels that are beside their slices
    const crowding = clampUnit(past / fontSize) * clampUnit((1 - chart.drawn) * 5);
    const opacity = label.opacity * (1 - crowding);
    // Labels that had to move away from their slices have a line back to them
    const reach = radius + out + fontSize * 0.1;
    const edge = { x: reach * Math.sin(middle), y: -reach * Math.cos(middle) };
    const nearest = getLineEnd(label, place, edge);
    const distance = Math.hypot(nearest.x - edge.x, nearest.y - edge.y);
    const lineOpacity =
      opacity *
      clampUnit((past - fontSize * 0.3) / (fontSize * 0.3)) *
      clampUnit((distance - fontSize * 0.5) / (fontSize * 0.3));
    if (lineOpacity > 0.01) {
      const lineShare = 1 - (fontSize * 0.12) / distance;
      objects.push(
        Line({
          startX: centerX + edge.x,
          startY: centerY + edge.y,
          endX: centerX + lerp(edge.x, nearest.x, lineShare),
          endY: centerY + lerp(edge.y, nearest.y, lineShare),
          color: inks.axis,
          width: fontSize * 0.035,
          opacity: lineOpacity,
        }),
      );
    }

    const addText = (text: string, left: number, middleY: number, props: Partial<Text>) => {
      const amount = (props.opacity ?? 1) * opacity;
      if (amount > 0.01) {
        objects.push(
          createLabel(chart, text, {
            ...props,
            x: centerX + left,
            y: centerY + middleY,
            anchor: Anchor.LEFT,
            opacity: amount,
          }),
        );
      }
    };
    // Names and values are side by side, or else one above the other with the same middle
    const { width: nameWidth, height: nameHeight } = nameSizes[c]!;
    const valueWidth = valueWidths[c]!;
    const left = place.x - label.width / 2;
    const nameX = lerp(place.x - nameWidth / 2, left, compact);
    const valueX = lerp(
      place.x - valueWidth / 2,
      left + nameAmount * (nameWidth + gapWidth * valueAmount),
      compact,
    );
    const spread = (isBoth * (1 - compact)) / 2;
    const isWrapped = nameHeight > lineHeight * 1.5;
    addText(categories[c]!.label, nameX, place.y - spread * lineHeight, {
      color: inks.muted,
      opacity: clampUnit(2 * nameAmount - 1),
      ...(isWrapped ? { width: nameWidth, alignment: Alignment.CENTER } : {}),
    });
    addText(texts[c]!, valueX, place.y + spread * nameHeight, {
      color: inks.text,
      opacity: clampUnit(2 * valueAmount - 1),
    });
  });
  return [...objects, ...drawOverlay()];
}
