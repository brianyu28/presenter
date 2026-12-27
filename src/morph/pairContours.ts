import { Position } from "../types/Position";
import {
  Contour,
  Curve,
  doubleBack,
  getCenter,
  getEdges,
  MeasuredContour,
  reverse,
} from "./contours";

/** Two outlines with as many curves as each other, so that each curve becomes another. */
export interface ContourPair {
  readonly from: readonly Curve[];
  readonly to: readonly Curve[];
  readonly isClosed: boolean;
}

export interface PairOptions {
  /** Whether what's inside an open outline is filled, so it can't be drawn as only a line. */
  readonly isFilled?: boolean;
  /** Whether each outline has to keep where it starts and which way it goes, for its dashes. */
  readonly isFromFixed?: boolean;
  readonly isToFixed?: boolean;
}

/** How many points along two outlines are compared to line them up. */
const SAMPLES = 64;

/** How close together two breaks can be before they're taken to be the same one. */
const MIN_BREAK = 1e-6;

/**
 * Pairs up the points of two outlines, so that moving each point straight to its partner turns one
 * outline into the other. Both keep their exact shapes at either end.
 */
export function pairContours(from: Contour, to: Contour, options: PairOptions = {}): ContourPair {
  const { isFilled = false, isFromFixed = false, isToFixed = false } = options;
  let [a, b] = [from, to];
  if (a.isClosed !== b.isClosed && !isFilled && !isFromFixed && !isToFixed) {
    // A line opens up into a closed shape, like a rubber band
    if (b.isClosed) {
      a = alignClosed(b, doubleBack(a), true);
    } else {
      b = alignClosed(a, doubleBack(b), true);
    }
  } else if (b.isClosed && !isToFixed) {
    b = alignClosed(a, b);
  } else if (a.isClosed && !isFromFixed) {
    a = alignClosed(b, a);
  } else if (!a.isClosed && !b.isClosed && !isToFixed) {
    b = alignOpen(a, b);
  } else if (!a.isClosed && !b.isClosed && !isFromFixed) {
    a = alignOpen(b, a);
  }

  const [measuredFrom, measuredTo] = [new MeasuredContour(a), new MeasuredContour(b)];
  const breaks = getSharedBreaks(measuredFrom, measuredTo);
  return {
    from: cutAt(measuredFrom, breaks),
    to: cutAt(measuredTo, breaks),
    isClosed: a.isClosed && b.isClosed,
  };
}

/** Returns a closed outline that starts wherever leaves its points the least far to move. */
function alignClosed(target: Contour, contour: Contour, canReverse = false): Contour {
  const points = normalize(new MeasuredContour(target).getPoints(SAMPLES));
  let best = { cost: Infinity, contour };
  for (const candidate of canReverse ? [contour, reverse(contour)] : [contour]) {
    const measured = new MeasuredContour(candidate);
    const candidatePoints = normalize(measured.getPoints(SAMPLES));
    let start = 0;
    let lowest = Infinity;
    for (let offset = 0; offset < SAMPLES; offset++) {
      const cost = getCost(points, candidatePoints, offset, lowest);
      if (cost < lowest) {
        [start, lowest] = [offset, cost];
      }
    }
    if (lowest < best.cost - 1e-9) {
      best = { cost: lowest, contour: measured.startAt(start / SAMPLES) };
    }
  }
  return best.contour;
}

function alignOpen(target: Contour, contour: Contour): Contour {
  const points = normalize(new MeasuredContour(target).getPoints(SAMPLES));
  const [forward, backward] = [contour, reverse(contour)].map((candidate) =>
    getCost(points, normalize(new MeasuredContour(candidate).getPoints(SAMPLES)), 0, Infinity),
  ) as [number, number];
  return backward < forward - 1e-9 ? reverse(contour) : contour;
}

/** Centers points and gives them the same size as others, to compare only their shapes. */
function normalize(points: readonly Position[]): Position[] {
  const edges = getEdges(points);
  const center = getCenter(edges);
  const size = Math.max(edges[2] - edges[0], edges[3] - edges[1]) || 1;
  return points.map(({ x, y }) => ({ x: (x - center.x) / size, y: (y - center.y) / size }));
}

/** Returns how far apart points are, giving up once that's more than `limit`. */
function getCost(
  points: readonly Position[],
  others: readonly Position[],
  offset: number,
  limit: number,
): number {
  let cost = 0;
  for (let i = 0; i < points.length && cost < limit; i++) {
    const [a, b] = [points[i]!, others[(i + offset) % others.length]!];
    cost += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  }
  return cost;
}

/** Returns where either outline goes from one curve to the next, as fractions of their lengths. */
function getSharedBreaks(from: MeasuredContour, to: MeasuredContour): number[] {
  // A point has nowhere to break
  const all = [from, to].flatMap((contour) => (contour.length === 0 ? [1] : contour.getBreaks()));
  const breaks: number[] = [];
  for (const fraction of all.sort((a, b) => a - b)) {
    if (fraction - (breaks.at(-1) ?? 0) > MIN_BREAK && fraction < 1 - MIN_BREAK) {
      breaks.push(fraction);
    }
  }
  return [...breaks, 1];
}

/** Cuts an outline into one curve between each of the breaks. */
function cutAt(measured: MeasuredContour, breaks: readonly number[]): Curve[] {
  const { curves } = measured.contour;
  if (measured.length === 0) {
    const [point] = curves[0]!;
    return breaks.map(() => [point, point, point, point]);
  }
  let start = 0;
  return breaks.map((end) => {
    const sliced = measured.slice(start, end);
    start = end;
    // Every place that the outline breaks is in the list, apart from differences too small to see
    return sliced.length === 1 ? sliced[0]! : getMainCurve(sliced);
  });
}

/** Leaves out the slivers of the curves on either side, which rounding can add to a slice. */
function getMainCurve(curves: readonly Curve[]): Curve {
  const longest = curves.reduce((best, curve) => (getReach(curve) > getReach(best) ? curve : best));
  return [curves[0]![0], longest[1], longest[2], curves.at(-1)![3]];
}

function getReach([a, b, c, d]: Curve): number {
  const [left, top, right, bottom] = getEdges([a, b, c, d]);
  return right - left + bottom - top;
}
