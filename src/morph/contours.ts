import { BoundingBox } from "../types/BoundingBox";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import type { PathCurve } from "../utils/objects/path/getPathCurves";

/** A cubic curve, as its start, its two control points, and its end. Lines are curves too. */
export type Curve = readonly [Position, Position, Position, Position];

/** One unbroken outline, with curves that each start where the last one ends. */
export interface Contour {
  readonly curves: readonly Curve[];
  /** Whether the end joins onto the start */
  readonly isClosed: boolean;
}

/** The left, top, right and bottom of something. */
export type Edges = readonly [left: number, top: number, right: number, bottom: number];

/** How many steps each curve is measured in, unless it needs to be more exact. */
const STEPS = 8;

/** How close two points are when they count as the same. */
const TOLERANCE = 1e-3;

export function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

export function mixPoints(from: Position, to: Position, amount: number): Position {
  return { x: mix(from.x, to.x, amount), y: mix(from.y, to.y, amount) };
}

export function getDistance(from: Position, to: Position): number {
  const [x, y] = [to.x - from.x, to.y - from.y];
  // Lines and arrows are measured each time that they're drawn, and Math.hypot is a lot slower
  return Math.sqrt(x * x + y * y);
}

export function isSamePoint(from: Position, to: Position): boolean {
  return Math.abs(from.x - to.x) < TOLERANCE && Math.abs(from.y - to.y) < TOLERANCE;
}

export function getLine(from: Position, to: Position): Curve {
  return [from, mixPoints(from, to, 1 / 3), mixPoints(from, to, 2 / 3), to];
}

/** Returns an outline that's only a point, for something to grow from or shrink into. */
export function getDot(point: Position): Contour {
  return { curves: [[point, point, point, point]], isClosed: true };
}

export function isStraight([a, b, c, d]: Curve): boolean {
  const length = getDistance(a, d);
  return Math.abs(getDistance(a, b) + getDistance(b, c) + getDistance(c, d) - length) < 0.01;
}

/** Returns the smallest box around a curve. */
export function getCurveBounds(curve: Curve): BoundingBox {
  const [a, , , d] = curve;
  // It's furthest at its ends, or where it turns back
  const turns = (["x", "y"] as const).flatMap((axis) => {
    const [p0, p1, p2, p3] = curve.map((point) => point[axis]) as [number, number, number, number];
    return getRoots(p3 - 3 * p2 + 3 * p1 - p0, 2 * (p2 - 2 * p1 + p0), p1 - p0);
  });
  const amounts = turns.filter((amount) => amount > 0 && amount < 1);
  const points = amounts.map((amount) => getPointOnCurve(curve, amount));
  const [left, top, right, bottom] = getEdges([a, d, ...points]);
  return BoundingBox({
    origin: Position({ x: left, y: top }),
    size: Size({ width: right - left, height: bottom - top }),
  });
}

/** Returns where `ax² + bx + c` is 0. */
function getRoots(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < 1e-9) {
    return b === 0 ? [] : [-c / b];
  }
  const root = Math.sqrt(b * b - 4 * a * c);
  return Number.isNaN(root) ? [] : [(-b + root) / (2 * a), (-b - root) / (2 * a)];
}

/** Cuts a curve in two, without changing its shape. */
export function splitCurve([a, b, c, d]: Curve, amount: number): [Curve, Curve] {
  const ab = mixPoints(a, b, amount);
  const bc = mixPoints(b, c, amount);
  const cd = mixPoints(c, d, amount);
  const abc = mixPoints(ab, bc, amount);
  const bcd = mixPoints(bc, cd, amount);
  const middle = mixPoints(abc, bcd, amount);
  return [
    [a, ab, abc, middle],
    [middle, bcd, cd, d],
  ];
}

export function getPointOnCurve([a, b, c, d]: Curve, amount: number): Position {
  const rest = 1 - amount;
  const wa = rest * rest * rest;
  const wb = 3 * rest * rest * amount;
  const wc = 3 * rest * amount * amount;
  const wd = amount * amount * amount;
  return {
    x: wa * a.x + wb * b.x + wc * c.x + wd * d.x,
    y: wa * a.y + wb * b.y + wc * c.y + wd * d.y,
  };
}

/** Turns the steps of a path into its separate outlines. */
export function getContours(steps: readonly PathCurve[]): Contour[] {
  const contours: Contour[] = [];
  let curves: Curve[] = [];
  let start: Position = { x: 0, y: 0 };
  let at = start;
  // Whether a move started an outline that hasn't been closed yet
  let isStarted = false;
  const finish = (isClosed: boolean) => {
    if (curves.length > 0) {
      contours.push(tidy({ curves, isClosed }));
    }
    curves = [];
  };
  for (const step of steps) {
    if (step.type === "close") {
      if (!isSamePoint(at, start)) {
        curves.push(getLine(at, start));
      }
      // A closed outline that's only a point says where a hole opens up from
      if (curves.length === 0 && isStarted) {
        curves.push(getDot(start).curves[0]!);
      }
      finish(true);
      at = start;
      isStarted = false;
      continue;
    }
    if (step.type === "move") {
      finish(false);
      start = step.to;
      isStarted = true;
    } else if (step.type === "cubic") {
      curves.push([at, step.control1, step.control2, step.to]);
    } else if (!isSamePoint(at, step.to)) {
      curves.push(getLine(at, step.to));
    }
    at = step.to;
  }
  finish(false);
  return contours;
}

/**
 * Closes an outline that ends where it started without saying so, when closing it doesn't add a
 * corner there. Some shapes also go on a little way past their start, over their first side, so that
 * the corner is covered.
 */
function tidy(contour: Contour): Contour {
  const { curves, isClosed } = contour;
  const start = curves[0]![0];
  if (isSamePoint(curves.at(-1)![3], start)) {
    const isSmooth = curves.length > 1 && isSmoothJoin(curves.at(-1)!, curves[0]!);
    return { curves, isClosed: isClosed || isSmooth };
  }
  const [last, previous] = [curves.at(-1)!, curves.at(-2)];
  const isPastStart =
    !isClosed &&
    curves.length > 2 &&
    previous !== undefined &&
    isSamePoint(previous[3], start) &&
    isOnLine(last[3], curves[0]!);
  return isPastStart ? { curves: curves.slice(0, -1), isClosed: true } : contour;
}

/** Whether one curve carries on into the next in the same direction, without a corner. */
function isSmoothJoin(curve: Curve, next: Curve): boolean {
  const end = getDirection([curve[3], curve[2], curve[1], curve[0]]);
  const start = getDirection(next);
  if (end === null || start === null) {
    return false;
  }
  // The end's direction points backward along the curve
  return end.x * start.x + end.y * start.y < -0.999;
}

/** Returns which way a curve, or a list of points, sets off from its start, as a unit vector. */
export function getDirection([start, ...rest]: readonly [
  Position,
  ...Position[],
]): Position | null {
  const next = rest.find((point) => !isSamePoint(point, start));
  if (next === undefined) {
    return null;
  }
  const length = getDistance(start, next);
  return { x: (next.x - start.x) / length, y: (next.y - start.y) / length };
}

/** Whether a point is on a curve that's a straight line. */
function isOnLine(point: Position, curve: Curve): boolean {
  const [from, control1, control2, to] = curve;
  const isBetween = (middle: Position) =>
    Math.abs(getDistance(from, middle) + getDistance(middle, to) - getDistance(from, to)) <
    TOLERANCE;
  return [control1, control2, point].every(isBetween);
}

/** Returns an outline with each of its points moved. */
export function mapContour(
  { curves, isClosed }: Contour,
  move: (point: Position) => Position,
): Contour {
  return {
    curves: curves.map(([a, b, c, d]): Curve => [move(a), move(b), move(c), move(d)]),
    isClosed,
  };
}

/** Returns an outline drawn in the other direction. */
export function reverse({ curves, isClosed }: Contour): Contour {
  return {
    curves: curves.map(([a, b, c, d]): Curve => [d, c, b, a]).reverse(),
    isClosed,
  };
}

/** Returns an outline that's drawn there and back, so that it's closed but has nothing inside. */
export function doubleBack(contour: Contour): Contour {
  return { curves: [...contour.curves, ...reverse(contour).curves], isClosed: true };
}

/** An outline whose length has been measured, to find places along it. */
export class MeasuredContour {
  readonly length: number;
  /** How far along the outline each curve starts, and the end */
  private readonly starts: readonly number[];
  /** How far along each curve each of its steps is */
  private readonly steps: readonly (readonly number[])[];

  constructor(
    readonly contour: Contour,
    private readonly stepCount = STEPS,
  ) {
    const starts = [0];
    this.steps = contour.curves.map((curve) => {
      const distances = [0];
      let previous = curve[0];
      for (let step = 1; step <= stepCount; step++) {
        const point = getPointOnCurve(curve, step / stepCount);
        distances.push(distances[step - 1]! + getDistance(previous, point));
        previous = point;
      }
      starts.push(starts.at(-1)! + distances[stepCount]!);
      return distances;
    });
    this.starts = starts;
    this.length = starts.at(-1)!;
  }

  /** Where each curve ends, as a fraction of the outline's length. */
  getBreaks(): number[] {
    return this.starts.slice(1).map((start) => (this.length === 0 ? 1 : start / this.length));
  }

  getPoint(fraction: number): Position {
    const [index, amount] = this.locate(fraction);
    return getPointOnCurve(this.contour.curves[index]!, amount);
  }

  /** Returns points that are evenly spaced along the outline. */
  getPoints(count: number): Position[] {
    // An open one has a point at each end
    const last = this.contour.isClosed ? count : count - 1;
    return Array.from({ length: count }, (_, i) => this.getPoint(i / last));
  }

  /** Returns part of the outline, between two fractions of its length. */
  slice(from: number, to: number): Curve[] {
    const [startIndex, startAmount] = this.locate(from);
    const [endIndex, endAmount] = this.locate(to);
    const { curves } = this.contour;
    const sliced: Curve[] = [];
    for (let index = startIndex; index <= endIndex; index++) {
      let curve = curves[index]!;
      let end = index === endIndex ? endAmount : 1;
      if (index === startIndex && startAmount > 0) {
        curve = splitCurve(curve, startAmount)[1];
        end = startAmount >= 1 ? 1 : (end - startAmount) / (1 - startAmount);
      }
      sliced.push(end < 1 ? splitCurve(curve, end)[0] : curve);
    }
    return sliced;
  }

  /** Returns the same closed outline, starting somewhere else along it. */
  startAt(fraction: number): Contour {
    const { contour } = this;
    if (fraction <= 0 || fraction >= 1) {
      return contour;
    }
    const curves = [...this.slice(fraction, 1), ...this.slice(0, fraction)];
    return {
      ...contour,
      // Leaves out slivers that are only points, which cutting at a curve's end can add
      curves: curves.filter(
        (curve) => curves.length <= 2 || !curve.every((point) => isSamePoint(point, curve[0])),
      ),
    };
  }

  /** Returns which curve a fraction of the length is on, and how far along the curve it is. */
  private locate(fraction: number): [index: number, amount: number] {
    const { stepCount } = this;
    const distance = fraction * this.length;
    let [low, high] = [0, this.steps.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (distance <= this.starts[middle + 1]!) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    const steps = this.steps[low]!;
    const rest = distance - this.starts[low]!;
    let step = 1;
    while (step < stepCount && steps[step]! < rest) {
      step++;
    }
    const [start, end] = [steps[step - 1]!, steps[step]!];
    const part = end === start ? 1 : (rest - start) / (end - start);
    return [low, Math.min(1, Math.max(0, (step - 1 + part) / stepCount))];
  }
}

export function getEdges(points: readonly Position[]): Edges {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return [left, top, right, bottom];
}

export function getCenter([left, top, right, bottom]: Edges): Position {
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

/** Returns the area inside points, which is negative if they go around the other way. */
export function getArea(points: readonly Position[]): number {
  return (
    points.reduce((sum, { x, y }, index) => {
      const next = points[(index + 1) % points.length]!;
      return sum + x * next.y - next.x * y;
    }, 0) / 2
  );
}

export function isInside({ x, y }: Position, points: readonly Position[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = [points[i]!, points[j]!];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}
