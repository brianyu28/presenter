import { Group } from "../../../objects/Group";
import { Line } from "../../../objects/Line";
import { Rectangle } from "../../../objects/Rectangle";
import { Text } from "../../../objects/Text";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { FontWeight } from "../../../types/FontWeight";
import { SlideObject } from "../../../types/SlideObject";
import { ChartScene } from "./ChartScene";
import { createLabel, createPath } from "./ChartStyle";
import { blendColors, fadeColor, getReadableColor, lerp } from "./math";
import { getLinePath } from "./shapes";
import { ChartAnnotation, ChartPlot, ChartProps, ChartX } from "./types";

/** The edges of an area. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Where an annotation is, in the chart's coordinates. */
type Placement =
  | { readonly type: "line" | "band"; readonly isUpright: boolean; readonly box: Box }
  | { readonly type: "note"; readonly x: number; readonly y: number };

export interface AnnotationOptions {
  readonly scene: ChartScene;
  readonly plot: Box;
  readonly isHorizontal: boolean;
  /** Returns where something on the x axis starts and ends, which is one spot unless it's a category. */
  readonly getX: (x: ChartX) => readonly [start: number, end: number] | null;
  readonly getY: (y: number) => number;
  /** Returns where the value of a series is drawn. */
  readonly getValuePoint: (
    x: ChartX,
    series: string | undefined,
  ) => { readonly x: number; readonly y: number } | null;
}

/** Whether an annotation is a note that points somewhere, rather than a line or band. */
export function isNote({ x, y, series }: ChartAnnotation): boolean {
  return (
    x !== undefined &&
    !isPair(x) &&
    !isPair(y) &&
    (y !== undefined || series !== undefined || typeof x === "string")
  );
}

/** Whether an annotation is a line up the chart with a label, which goes above the chart. */
export function isUprightLine(annotation: ChartAnnotation, isHorizontal: boolean): boolean {
  const { x, y, label = "" } = annotation;
  return (
    label !== "" &&
    !isNote(annotation) &&
    !isPair(x) &&
    !isPair(y) &&
    (x !== undefined) !== isHorizontal
  );
}

function isPair<T>(value: T | readonly [T, T] | undefined): value is readonly [T, T] {
  return Array.isArray(value);
}

function getPlacement(annotation: ChartAnnotation, options: AnnotationOptions): Placement | null {
  const { plot, isHorizontal, getX, getY, getValuePoint } = options;
  const { x, y, series } = annotation;
  if (isNote(annotation)) {
    const at = x as ChartX;
    if (typeof y !== "number") {
      const point = getValuePoint(at, series);
      return point === null ? null : { type: "note", ...point };
    }
    const span = getX(at);
    if (span === null) {
      return null;
    }
    const [u, v] = [(span[0] + span[1]) / 2, getY(y)];
    return isHorizontal ? { type: "note", x: v, y: u } : { type: "note", x: u, y: v };
  }

  const isAlongX = x !== undefined;
  let from: number;
  let to: number;
  if (isAlongX) {
    const [start, end] = isPair(x) ? [getX(x[0]), getX(x[1])] : [getX(x), getX(x)];
    if (start === null || end === null) {
      return null;
    }
    from = Math.min(...start, ...end);
    to = Math.max(...start, ...end);
    if (!isPair(x)) {
      // A line at a category goes up the middle of it
      from = to = (from + to) / 2;
    }
  } else if (y !== undefined) {
    const [start, end] = isPair(y) ? y : [y, y];
    from = Math.min(getY(start), getY(end));
    to = Math.max(getY(start), getY(end));
  } else {
    return null;
  }

  const isUpright = isAlongX !== isHorizontal;
  const [min, max] = isUpright ? [plot.left, plot.right] : [plot.top, plot.bottom];
  if (to < min - 0.5 || from > max + 0.5) {
    return null;
  }
  [from, to] = [Math.max(from, min), Math.min(to, max)];
  return {
    type: isPair(x) || isPair(y) ? "band" : "line",
    isUpright,
    box: isUpright ? { ...plot, left: from, right: to } : { ...plot, top: from, bottom: to },
  };
}

function blendPlacements(from: Placement, to: Placement, progress: number): Placement {
  if (from.type === "note" && to.type === "note") {
    return {
      type: "note",
      x: lerp(from.x, to.x, progress),
      y: lerp(from.y, to.y, progress),
    };
  }
  if (from.type === "note" || to.type === "note") {
    return to;
  }
  return {
    ...to,
    box: {
      left: lerp(from.box.left, to.box.left, progress),
      top: lerp(from.box.top, to.box.top, progress),
      right: lerp(from.box.right, to.box.right, progress),
      bottom: lerp(from.box.bottom, to.box.bottom, progress),
    },
  };
}

/** Matches up annotations with themselves before a change, by their label, or else their place. */
function pairAnnotations(
  from: readonly ChartAnnotation[],
  to: readonly ChartAnnotation[],
): { readonly from: ChartAnnotation | null; readonly to: ChartAnnotation | null }[] {
  const getShape = (annotation: ChartAnnotation) =>
    `${isNote(annotation)} ${isPair(annotation.x)} ${isPair(annotation.y)} ${annotation.x === undefined}`;
  const remaining = new Set(from);
  const matches = new Map<ChartAnnotation, ChartAnnotation>();
  const match = (test: (a: ChartAnnotation, b: ChartAnnotation) => boolean) => {
    for (const annotation of to) {
      const other = [...remaining].find((a) => !matches.has(annotation) && test(a, annotation));
      if (other !== undefined) {
        matches.set(annotation, other);
        remaining.delete(other);
      }
    }
  };
  match((a, b) => a === b);
  match((a, b) => getShape(a) === getShape(b) && a.label === b.label);
  match((a, b) => getShape(a) === getShape(b) && from.indexOf(a) === to.indexOf(b));
  return [
    ...[...remaining].map((annotation) => ({ from: annotation, to: null })),
    ...to.map((annotation) => ({ from: matches.get(annotation) ?? null, to: annotation })),
  ];
}

/** Draws lines, bands and notes: bands go behind the data, and the rest in front of it. */
export function drawAnnotations(options: AnnotationOptions): {
  readonly behind: SlideObject[];
  readonly inFront: SlideObject[];
} {
  const { scene } = options;
  const { chart, get } = scene;
  const change = get("annotations");
  const behind: SlideObject[] = [];
  const inFront: SlideObject[] = [];
  const pairs =
    change.from === change.to
      ? change.to.map((annotation) => ({ from: annotation, to: annotation }))
      : pairAnnotations(change.from, change.to);
  const annotationsDrawn = Math.min(1, Math.max(0, chart.drawn * 5 - 4));

  for (const { from, to } of pairs) {
    const [start, end] = [from, to].map((side) =>
      side === null ? null : getPlacement(side, options),
    ) as [Placement | null, Placement | null];
    const placement =
      start !== null && end !== null
        ? blendPlacements(start, end, change.progress)
        : (end ?? start);
    if (placement === null) {
      continue;
    }
    const { label = "", dashed = true } = (to ?? from)!;
    const opacity =
      lerp(start === null ? 0 : 1, end === null ? 0 : 1, change.progress) * annotationsDrawn;
    if (opacity <= 0) {
      continue;
    }
    const style = blendStyles(
      getStyle(chart, (from ?? to)!),
      getStyle(chart, (to ?? from)!),
      change.progress,
    );
    if (placement.type === "note") {
      inFront.push(...drawNote(options, placement, label, style, opacity));
    } else if (placement.type === "band") {
      behind.push(
        Rectangle({
          x: placement.box.left,
          y: placement.box.top,
          width: placement.box.right - placement.box.left,
          height: placement.box.bottom - placement.box.top,
          fillColor: style.background,
          strokeColor: style.border,
          strokeWidth: style.borderWidth,
          cornerRadius: style.cornerRadius,
          opacity,
        }),
      );
      if (label !== "") {
        const { fontSize } = style;
        const top = placement.box.top + fontSize * 0.15;
        inFront.push(
          drawAlignedLabel(options, placement.box, label, style, fontSize * 0.3, {
            y: top,
            anchor: Anchor.TOP_LEFT,
            opacity,
          }),
        );
      }
    } else {
      inFront.push(...drawLine(options, placement, label, style, dashed, opacity));
    }
  }
  return { behind, inFront };
}

/** An annotation's look, with what isn't given made from its color and the chart's font size. */
interface AnnotationStyle {
  readonly ink: Color;
  readonly background: Color;
  readonly label: Color;
  readonly border: Color;
  readonly fontSize: number;
  readonly lineWidth: number;
  readonly borderWidth: number;
  readonly cornerRadius: number;
  /** Where the label is, from 0 at the left to 1 at the right. */
  readonly labelPlace: number;
}

const LABEL_PLACES: Readonly<Record<Alignment, number>> = {
  [Alignment.LEFT]: 0,
  [Alignment.CENTER]: 0.5,
  [Alignment.RIGHT]: 1,
};

function getStyle(chart: ChartProps, annotation: ChartAnnotation): AnnotationStyle {
  const { color: ink = chart.color, fontSize = chart.fontSize } = annotation;
  const isBand = isPair(annotation.x) || isPair(annotation.y);
  const isPointing = isNote(annotation);
  const background = annotation.backgroundColor ?? (isBand ? fadeColor(ink, 0.12) : ink);
  return {
    ink,
    background,
    label:
      annotation.labelColor ??
      (isPointing && background.alpha > 0.5 ? getReadableColor(background) : ink),
    border: annotation.borderColor ?? ink,
    fontSize,
    lineWidth: annotation.lineWidth ?? chart.fontSize * (isPointing ? 0.05 : 0.06),
    borderWidth: annotation.borderWidth ?? 0,
    cornerRadius: annotation.cornerRadius ?? (isPointing ? fontSize * 0.25 : 0),
    labelPlace:
      LABEL_PLACES[annotation.labelAlignment ?? (isBand ? Alignment.LEFT : Alignment.RIGHT)],
  };
}

function blendStyles(
  from: AnnotationStyle,
  to: AnnotationStyle,
  progress: number,
): AnnotationStyle {
  return {
    ink: blendColors(from.ink, to.ink, progress),
    background: blendColors(from.background, to.background, progress),
    label: blendColors(from.label, to.label, progress),
    border: blendColors(from.border, to.border, progress),
    fontSize: lerp(from.fontSize, to.fontSize, progress),
    lineWidth: lerp(from.lineWidth, to.lineWidth, progress),
    borderWidth: lerp(from.borderWidth, to.borderWidth, progress),
    cornerRadius: lerp(from.cornerRadius, to.cornerRadius, progress),
    labelPlace: lerp(from.labelPlace, to.labelPlace, progress),
  };
}

/** Writes a label at the left, middle or right of a box, or anywhere between them. */
function drawAlignedLabel(
  { scene: { chart, measure } }: AnnotationOptions,
  box: Box,
  text: string,
  style: AnnotationStyle,
  margin: number,
  props: Partial<Text>,
): Text {
  const label = createLabel(chart, text, {
    fontSize: style.fontSize,
    color: style.label,
    ...props,
  });
  const room = box.right - box.left - 2 * margin - measure(label).width;
  return { ...label, x: box.left + margin + Math.max(0, room) * style.labelPlace };
}

function drawLine(
  options: AnnotationOptions,
  { box, isUpright }: Exclude<Placement, { type: "note" }>,
  label: string,
  style: AnnotationStyle,
  isDashed: boolean,
  opacity: number,
): SlideObject[] {
  const { chart, size } = options.scene;
  const { fontSize, lineWidth } = style;
  const [from, to] = [
    { x: box.left, y: box.top },
    { x: box.right, y: box.bottom },
  ];
  const objects: SlideObject[] = [
    createPath(size, getLinePath([from, to]), {
      dashLength: isDashed ? Math.max(chart.fontSize * 0.25 + lineWidth, lineWidth * 3) : 0,
      dashGap: Math.max(chart.fontSize * 0.2 - lineWidth, lineWidth * 1.5),
      strokeColor: style.ink,
      strokeWidth: lineWidth,
      isRounded: true,
      opacity,
    }),
  ];
  if (label !== "") {
    objects.push(
      isUpright
        ? createLabel(chart, label, {
            x: box.left,
            y: box.top - fontSize * 0.15,
            anchor: Anchor.BOTTOM,
            fontSize,
            color: style.label,
            opacity,
          })
        : drawAlignedLabel(options, box, label, style, 0, {
            y: box.top - fontSize * 0.05 - lineWidth / 2,
            anchor: Anchor.BOTTOM_LEFT,
            opacity,
          }),
    );
  }
  return objects;
}

/** Notes point from above or, in a horizontal chart, from the right. */
function drawNote(
  { scene, isHorizontal }: AnnotationOptions,
  { x, y }: { readonly x: number; readonly y: number },
  label: string,
  style: AnnotationStyle,
  opacity: number,
): SlideObject[] {
  const { chart, getAmount } = scene;
  const { fontSize } = style;
  // Further away if the value is written there too
  const start = chart.pointRadius * 1.3;
  const written = getAmount("showValues") * chart.fontSize * (isHorizontal ? 2 : 1.15);
  const end = chart.fontSize * 0.75 + written;
  const line = isHorizontal
    ? { startX: x + start + written, startY: y, endX: x + end, endY: y }
    : { startX: x, startY: y - start - written, endX: x, endY: y - end };
  return [
    Line({ ...line, color: style.ink, width: style.lineWidth, opacity }),
    createLabel(chart, label, {
      ...(isHorizontal
        ? { x: x + end, y, anchor: Anchor.LEFT }
        : { x, y: y - end, anchor: Anchor.BOTTOM }),
      fontSize,
      fontWeight: FontWeight.BOLD,
      color: style.label,
      backgroundColor: style.background,
      borderColor: style.border,
      borderWidth: style.borderWidth,
      cornerRadius: style.cornerRadius,
      paddingX: fontSize * 0.35,
      paddingY: fontSize * 0.15,
      opacity,
    }),
  ];
}

/** How much room notes need past the value they point at. */
export function getNoteRoom(
  { fontSize, showValues }: ChartProps,
  { fontSize: noteSize = fontSize }: ChartAnnotation,
): number {
  return fontSize * (0.75 + (showValues ? 1.15 : 0)) + noteSize * 1.65;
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
