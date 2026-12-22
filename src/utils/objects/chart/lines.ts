import { clampUnit, lerp } from "./math";

/** A point on a line or area: `u` is along the x axis and `v` along the y axis, in pixels. */
export interface LinePoint {
  readonly u: number;
  readonly v: number;
  /** Where the area under the line starts */
  readonly base: number;
}

export interface LinkedPoint extends LinePoint {
  /** Whether the line goes through the point before and after a change. */
  readonly isLinkedBefore: boolean;
  readonly isLinkedAfter: boolean;
}

interface LineOptions {
  /** How much the line bends, from 0 to 1. */
  readonly curve: number;
  /** How far along the change is. */
  readonly progress: number;
  /** Where the line is drawn up to. */
  readonly reach: number;
  /**
   * 1 for parts of the line that are added or removed to be there all through the change, and 0 for
   * them to be drawn and erased along it.
   */
  readonly hold: number;
}

/** The parts of a line that can be seen, and how much each of its points can be. */
export interface VisibleLine {
  readonly parts: readonly LinePoint[][];
  readonly visibility: readonly number[];
}

/**
 * Returns a line through some points, leaving out gaps. Where a change adds points, the line
 * extends to reach them, and where it removes them, the line draws back.
 */
export function getVisibleLine(points: readonly LinkedPoint[], options: LineOptions): VisibleLine {
  const { curve, progress, reach, hold } = options;
  const isLinked = (i: number, side: "isLinkedBefore" | "isLinkedAfter") =>
    points[i]![side] && points[i + 1]![side];
  const before = getCurve(points, curve, (i) => isLinked(i, "isLinkedBefore"));
  const after = getCurve(points, curve, (i) => isLinked(i, "isLinkedAfter"));

  // How far each stretch that's being added or removed is drawn
  const limits = points.map(() => Infinity);
  const visibility = points.map((point) =>
    lerp(point.isLinkedBefore ? 1 : 0, point.isLinkedAfter ? 1 : 0, progress),
  );
  for (let start = 0; start < points.length - 1;) {
    const isAdded = before[start] === null && after[start] !== null;
    const isRemoved = before[start] !== null && after[start] === null;
    let end = start + 1;
    if (!isAdded && !isRemoved) {
      start = end;
      continue;
    }
    while (
      end < points.length - 1 &&
      (before[end] === null) === isAdded &&
      (after[end] === null) === isRemoved
    ) {
      end++;
    }
    const [from, to] = [points[start]!.u, points[end]!.u];
    const amount = lerp(isAdded ? progress : 1 - progress, 1, hold);
    for (let i = start; i < end; i++) {
      limits[i] = lerp(from, to, amount);
    }
    for (let i = start; i <= end; i++) {
      const point = points[i]!;
      if (point.isLinkedBefore !== point.isLinkedAfter) {
        const fraction = to === from ? 0 : (point.u - from) / (to - from);
        visibility[i] = clampUnit((amount - fraction * 0.92) / 0.08);
      }
    }
    start = end;
  }

  const parts: LinePoint[][] = [];
  let part: LinePoint[] | null = null;
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [before[i], after[i]];
    const samples =
      a && b
        ? b.map((sample, s) => ({ ...sample, v: lerp(a[s]!.v, sample.v, progress) }))
        : (a ?? b);
    if (!samples) {
      part = null;
      continue;
    }
    const limit = Math.min(limits[i]!, reach);
    const cut = cutLine(samples, limit);
    if (cut.length < 2) {
      part = null;
      continue;
    }
    if (part === null) {
      part = [...cut];
      parts.push(part);
    } else {
      part.push(...cut.slice(1));
    }
    if (samples.at(-1)!.u > limit + 1e-6) {
      part = null;
    }
  }
  return { parts, visibility };
}

/** Cuts a line off where it reaches `limit`. */
function cutLine(points: readonly LinePoint[], limit: number): LinePoint[] {
  const result: LinePoint[] = [];
  for (const [i, point] of points.entries()) {
    if (point.u <= limit + 1e-6) {
      result.push(point);
      continue;
    }
    const previous = points[i - 1];
    if (previous !== undefined && previous.u < limit) {
      result.push(mixPoints(previous, point, (limit - previous.u) / (point.u - previous.u)));
    }
    break;
  }
  return result;
}

function mixPoints(from: LinePoint, to: LinePoint, amount: number): LinePoint {
  return {
    u: lerp(from.u, to.u, amount),
    v: lerp(from.v, to.v, amount),
    base: lerp(from.base, to.base, amount),
  };
}

/**
 * Returns points along the line from each point to the next, or `null` where the points aren't
 * linked. Curves don't go past the points they join, so that they don't invent peaks.
 */
function getCurve(
  points: readonly LinePoint[],
  curve: number,
  isLinked: (index: number) => boolean,
): (LinePoint[] | null)[] {
  const links = points.slice(1).map((_, i) => isLinked(i));
  if (curve <= 0) {
    return links.map((link, i) => (link ? [points[i]!, points[i + 1]!] : null));
  }
  const tops = getTangents(points, links, "v");
  const bases = getTangents(points, links, "base");
  return links.map((link, i) => {
    if (!link) {
      return null;
    }
    const [a, b] = [points[i]!, points[i + 1]!];
    const width = b.u - a.u;
    const steps = Math.min(16, Math.max(1, Math.ceil(Math.abs(width) / 12)));
    return Array.from({ length: steps + 1 }, (_, step): LinePoint => {
      const t = step / steps;
      const straight = mixPoints(a, b, t);
      const bend = (key: "v" | "base", tangents: readonly (readonly [number, number])[]) => {
        const [start, end] = tangents[i]!;
        const smooth =
          (2 * t ** 3 - 3 * t ** 2 + 1) * a[key] +
          (t ** 3 - 2 * t ** 2 + t) * width * start +
          (3 * t ** 2 - 2 * t ** 3) * b[key] +
          (t ** 3 - t ** 2) * width * end;
        return lerp(straight[key], smooth, curve);
      };
      return { u: straight.u, v: bend("v", tops), base: bend("base", bases) };
    });
  });
}

/** Returns the slopes that each part of a curve starts and ends with. */
function getTangents(
  points: readonly LinePoint[],
  links: readonly boolean[],
  key: "v" | "base",
): (readonly [number, number])[] {
  const slopes = links.map((_, i) => {
    const width = points[i + 1]!.u - points[i]!.u;
    return Math.abs(width) < 1e-6 ? 0 : (points[i + 1]![key] - points[i]![key]) / width;
  });
  const tangents = points.map((_, i) => {
    const before = links[i - 1] ? slopes[i - 1]! : null;
    const after = links[i] ? slopes[i]! : null;
    if (before === null || after === null) {
      return after ?? before ?? 0;
    }
    return before * after <= 0 ? 0 : (before + after) / 2;
  });
  return slopes.map((slope, i) => {
    if (slope === 0) {
      return [0, 0];
    }
    const [a, b] = [tangents[i]! / slope, tangents[i + 1]! / slope];
    const length = Math.hypot(a, b);
    const scale = length > 3 ? 3 / length : 1;
    return [scale * a * slope, scale * b * slope];
  });
}

/** Cuts a line to the parts between two positions along the x axis and two along the y axis. */
export function clipLine(
  points: readonly LinePoint[],
  [minU, maxU]: readonly [number, number],
  [minV, maxV]: readonly [number, number],
): LinePoint[][] {
  const isInside = ({ u, v }: LinePoint) =>
    u >= minU - 0.5 && u <= maxU + 0.5 && v >= minV - 0.5 && v <= maxV + 0.5;
  if (points.every(isInside)) {
    return [[...points]];
  }
  const parts: LinePoint[][] = [];
  let part: LinePoint[] | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    let start = 0;
    let end = 1;
    for (const [from, to, min, max] of [
      [a.u, b.u, minU, maxU],
      [a.v, b.v, minV, maxV],
    ] as const) {
      if (from === to) {
        if (from < min || from > max) {
          end = -1;
        }
        continue;
      }
      const [t0, t1] = [(min - from) / (to - from), (max - from) / (to - from)];
      start = Math.max(start, Math.min(t0, t1));
      end = Math.min(end, Math.max(t0, t1));
    }
    if (start >= end) {
      part = null;
      continue;
    }
    if (part === null || start > 0) {
      part = [mixPoints(a, b, start)];
      parts.push(part);
    }
    part.push(mixPoints(a, b, end));
    if (end < 1) {
      part = null;
    }
  }
  return parts;
}
