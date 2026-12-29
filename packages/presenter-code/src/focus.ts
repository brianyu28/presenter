import { type Color, Easing, type EasingFunction, interpolateColor, Path } from "presenter";

import { indentLength, lineText, locateSpan, type Location, type TextSpan } from "./document";
import { MOVE_ASIDE_COLS } from "./plan";
import { type Band, bandsPath, blendBands } from "./shapes";
import { asideAt, type PlacedRow, type TextFrame, travelAt } from "./timeline";

export interface FocusOptions {
  /** "hug" follows the code's outline line by line. "box" is one rectangle around it all. */
  readonly shape: "hug" | "box";
  /** Opacity of code outside the focus, or 1 to leave it alone. */
  readonly dim: number;
  /** Whether to draw the highlight behind the focused code. */
  readonly highlight: boolean;
  readonly color: Color;
  readonly paddingX: number;
  readonly paddingY: number;
  readonly cornerRadius: number;
  readonly duration: number;
  readonly easing: EasingFunction;
}

/** Sizes that are `null` unless they're set, to scale with the font size. */
type Scaled = "paddingX" | "paddingY" | "cornerRadius";
export type FocusDefaults = Omit<FocusOptions, Scaled> & {
  readonly [K in Scaled]: number | null;
};

/** A part of the text in focus. */
export interface Spot {
  /** Its highlight, which moves here from the spot with the same id in the focus before. */
  readonly id: number;
  readonly span: TextSpan;
  readonly style: FocusDefaults;
}

/** What's in focus. Where it is, and whether it's still there, come from the text. */
export interface FocusState {
  readonly spots: readonly Spot[];
  readonly dim: number;
  /** Milliseconds for the focus to fade once its text is deleted. */
  readonly fadeDuration: number;
}

export const NO_FOCUS: FocusState = { spots: [], dim: 1, fadeDuration: 0 };

/** The focus, or how far it is from one focus to another. */
export interface FocusChange {
  readonly from: FocusState;
  readonly to: FocusState;
  readonly progress: number;
}

/** Sizes of text, in pixels. */
export interface TextMetrics {
  readonly fontSize: number;
  readonly charWidth: number;
  /** From the top of one line to the top of the next. */
  readonly pitch: number;
  /** The height of one line, from the top of its letters to the bottom. */
  readonly lineBox: number;
  /** Where text starts, after any line numbers. */
  readonly gutter: number;
}

// Dimming

/** An opacity between two others, rounded so that fewer runs of text look different. */
const blendOpacity = (from: number, to: number, p: number) =>
  Math.round((from + (to - from) * p) * 50) / 50;

/** How far a focus has faded since its text was deleted, from 0 to 1. */
const fadedAt = (elapsed: number, { fadeDuration }: FocusState) =>
  fadeDuration <= 0 ? 1 : Easing.CUBIC(Math.min(1, elapsed / fadeDuration));

/** The opacity of a line's characters, or of each if they're different. */
type LineOpacity = number | ((col: number) => number);

/** Works out how much one focus dims each line, if it does. */
function dimming(focus: FocusState, rows: readonly PlacedRow[], frame: TextFrame) {
  const { spots } = focus;
  if (spots.length === 0 || focus.dim >= 1) return null;
  // Once everything in focus is deleted, the text around it comes back
  const deletions = spots.map(({ span }) => frame.lastWith(span)?.elapsed ?? -1);
  const elapsed = Math.min(...deletions);
  const dim = elapsed < 0 ? focus.dim : blendOpacity(focus.dim, 1, fadedAt(elapsed, focus));
  if (dim >= 1) return null;

  const lines = rows.map(({ row }) => row);
  const locations = spots.map(({ span }) => locateSpan(lines, span)).filter((at) => at !== null);
  return (line: number): LineOpacity => {
    const { length } = lines[line]!.chars;
    const inFocus = locations.flatMap(({ from, to }) =>
      line < from.line || line > to.line
        ? []
        : [[line === from.line ? from.col : 0, line === to.line ? to.col : length] as const],
    );
    if (inFocus.length === 0) return dim;
    if (inFocus.some(([start, end]) => start <= 0 && end >= length)) return 1;
    return (col) => (inFocus.some(([start, end]) => col >= start && col < end) ? 1 : dim);
  };
}

/** Works out the opacity of each line of `rows`, which are the frame's, or a move's in it. */
export function lineOpacities(
  { from, to, progress }: FocusChange,
  rows: readonly PlacedRow[],
  frame: TextFrame,
): (line: number) => LineOpacity {
  const after = dimming(to, rows, frame);
  const before = from === to ? after : dimming(from, rows, frame);
  if (before === null && after === null) return () => 1;
  if (from === to) return after!;
  return (line) => {
    const a = before?.(line) ?? 1;
    const b = after?.(line) ?? 1;
    if (typeof a === "number" && typeof b === "number") return blendOpacity(a, b, progress);
    const at = (opacity: LineOpacity, col: number) =>
      typeof opacity === "number" ? opacity : opacity(col);
    return (col) => blendOpacity(at(a, col), at(b, col), progress);
  };
}

// Highlights

/** The bands around some text, given where each line is. */
function bandsAround(
  rows: readonly PlacedRow[],
  { from, to }: Location,
  style: FocusDefaults,
  { fontSize, charWidth, gutter, lineBox, pitch }: TextMetrics,
): Band[] {
  const paddingX = style.paddingX ?? 0.18 * fontSize;
  const paddingY = style.paddingY ?? 0.04 * fontSize;
  const spans: ([number, number] | null)[] = [];
  for (let line = from.line; line <= to.line; line++) {
    const text = lineText(rows[line]!.row);
    const end = text.trimEnd().length;
    const left = Math.max(line === from.line ? from.col : 0, indentLength(text));
    const right = Math.min(line === to.line ? to.col : end, end);
    spans.push(right > left ? [left, right] : null);
  }
  // Blank lines take the shape of the line above them
  let shape = spans.find((span) => span !== null) ?? ([from.col, from.col + 1] as const);
  const bands = spans.map((span, i) => {
    shape = span ?? shape;
    const line = from.line + i;
    const top = rows[line]!.line * pitch;
    const above = i === 0 ? null : rows[line - 1]!.line * pitch;
    const below = i === spans.length - 1 ? null : rows[line + 1]!.line * pitch;
    return {
      // Lines meet halfway between them
      top: above === null ? top - paddingY : (above + lineBox + top) / 2,
      bottom: below === null ? top + lineBox + paddingY : (top + lineBox + below) / 2,
      left: gutter + shape[0] * charWidth - paddingX,
      right: gutter + shape[1] * charWidth + paddingX,
    };
  });
  if (style.shape === "hug") return bands;
  const left = Math.min(...bands.map((b) => b.left));
  const right = Math.max(...bands.map((b) => b.right));
  return bands.map((b) => ({ ...b, left, right }));
}

/** The bands around a spot's text as it is in a frame, or null if it isn't there. */
function spotBands(spot: Spot, frame: TextFrame, metrics: TextMetrics): Band[] | null {
  const bandsIn = (rows: readonly PlacedRow[]) => {
    const lines = rows.map(({ row }) => row);
    const at = locateSpan(lines, spot.span);
    return at === null ? null : bandsAround(rows, at, spot.style, metrics);
  };
  const { move } = frame;
  if (move === null) return bandsIn(frame.rows);
  const before = bandsIn(move.from);
  const after = bandsIn(move.to);
  if (before === null || after === null) return before ?? after;
  const { isBetweenLines, moved, progress } = move;
  const bands = blendBands(before, after, travelAt(progress, isBetweenLines));
  // Step aside with text moving between lines
  const aside = isBetweenLines && moved.has(spot.span.uids[0]!) ? asideAt(progress) : 0;
  const dx = aside * MOVE_ASIDE_COLS * metrics.charWidth;
  return bands.map((band) => ({ ...band, left: band.left + dx, right: band.right + dx }));
}

interface Highlight {
  readonly bands: Band[];
  readonly color: Color;
  readonly cornerRadius: number;
  readonly opacity: number;
}

/** A spot's highlight as it is in a frame, fading where it last was if its text is deleted. */
function highlightOf(
  spot: Spot | undefined,
  focus: FocusState,
  frame: TextFrame,
  metrics: TextMetrics,
): Highlight | null {
  if (spot === undefined || !spot.style.highlight) return null;
  const last = frame.lastWith(spot.span);
  const opacity = last === null ? 1 : 1 - fadedAt(last.elapsed, focus);
  if (opacity <= 0) return null;
  const bands = spotBands(spot, last?.frame ?? frame, metrics);
  if (bands === null) return null;
  const { color, cornerRadius } = spot.style;
  return { bands, color, cornerRadius: cornerRadius ?? 0.14 * metrics.fontSize, opacity };
}

function blendHighlights(a: Highlight | null, b: Highlight | null, p: number): Highlight | null {
  if (a === null) return b && { ...b, opacity: b.opacity * p };
  if (b === null) return { ...a, opacity: a.opacity * (1 - p) };
  const mix = (x: number, y: number) => x + (y - x) * p;
  return {
    bands: blendBands(a.bands, b.bands, p),
    color: interpolateColor.interpolate(a.color, b.color, p),
    cornerRadius: mix(a.cornerRadius, b.cornerRadius),
    opacity: mix(a.opacity, b.opacity),
  };
}

/** Draws the highlight of each spot, sliding and stretching from one focus to the next. */
export function drawHighlights(
  { from, to, progress }: FocusChange,
  frame: TextFrame,
  metrics: TextMetrics,
): Path[] {
  const ids = new Set([...from.spots, ...to.spots].map((spot) => spot.id));
  return [...ids].flatMap((id) => {
    const find = (focus: FocusState) =>
      highlightOf(
        focus.spots.find((spot) => spot.id === id),
        focus,
        frame,
        metrics,
      );
    const after = find(to);
    const shown = from === to ? after : blendHighlights(find(from), after, progress);
    if (shown === null || shown.opacity <= 0) return [];
    return [
      Path({
        path: bandsPath(shown.bands, shown.cornerRadius),
        width: 1000,
        height: 1000,
        viewboxWidth: 1000,
        viewboxHeight: 1000,
        fillColor: shown.color,
        strokeWidth: 0,
        opacity: shown.opacity,
      }),
    ];
  });
}

// Changing the focus

let nextId = 0;

/** Text to focus on. */
export interface Target {
  readonly span: TextSpan;
}

export const isSameSpan = (a: Target, b: Target) =>
  a.span.uids[0] === b.span.uids[0] && a.span.uids.at(-1) === b.span.uids.at(-1);

/**
 * The focus after moving it to `targets`, which are in order. Parts that stay in focus keep their
 * highlights, and the other highlights move to new parts in order. With `add`, they all stay.
 */
export function moveFocus(
  old: readonly Spot[],
  targets: readonly Target[],
  style: FocusDefaults,
  add: boolean,
): FocusState {
  const make = (target: Target, id = nextId++): Spot => ({ id, span: target.span, style });
  const isIn = (list: readonly Target[]) => (target: Target) =>
    list.some((other) => isSameSpan(other, target));
  const staying = old.filter(isIn(targets));
  const leaving = old.filter((spot) => !isIn(targets)(spot));
  const arriving = targets.filter((target) => !isIn(old)(target));
  const spots = add
    ? [...old, ...arriving.map((target) => make(target))]
    : [
        ...staying.map((spot) => make(spot, spot.id)),
        ...arriving.map((target, i) => make(target, leaving[i]?.id)),
      ];
  return { spots, dim: style.dim, fadeDuration: Math.min(style.duration, 300) };
}
