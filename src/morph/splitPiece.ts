import { Position } from "../types/Position";
import {
  Contour,
  Curve,
  getCenter,
  getDistance,
  getEdges,
  getLine,
  MeasuredContour,
} from "./contours";
import { getPieceEdges, MorphPiece } from "./pieces";

/** How far slices go past each other, in pixels, so that nothing shows between them. */
const OVERLAP = 0.5;

/** How many places along a closed outline are tried as where its first part starts. */
const STARTS = 24;

/**
 * Splits a piece into parts that look the same together, for other pieces to each become one of. The
 * parts are laid out like `others`, in the same order.
 */
export function splitPiece<T extends MorphPiece>(piece: T, others: readonly MorphPiece[]): T[] {
  if (piece.fill === null) {
    return splitStroke(piece, others);
  }
  return sliceFill(piece, others);
}

/** Cuts a filled piece into slices, across the direction that the others go in. */
function sliceFill<T extends MorphPiece>(piece: T, others: readonly MorphPiece[]): T[] {
  const boxes = others.map(getPieceEdges);
  const centers = boxes.map(getCenter);
  const [left, top, right, bottom] = getEdges(centers);
  const isAcross = right - left >= bottom - top;
  const [first, last] = [centers[0]!, centers.at(-1)!];
  const isBackward = isAcross ? first.x > last.x : first.y > last.y;

  // Bigger pieces become bigger slices, though none are too thin to see
  const sizes = boxes.map((box) => (isAcross ? box[2] - box[0] : box[3] - box[1]));
  const average = sizes.reduce((sum, size) => sum + size, 0) / sizes.length;
  const weights = sizes.map((size) => size + average / 2 || 1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);

  const outer = getOutlinePoints(piece.outer);
  const holes = piece.holes.map(getOutlinePoints);
  const edges = getEdges(outer);
  const [start, end] = isAcross ? [edges[0], edges[2]] : [edges[1], edges[3]];
  let sum = 0;
  return weights.map((weight) => {
    const range = [sum, (sum += weight)].map((value) => value / total) as [number, number];
    const [from, to] = isBackward ? [1 - range[1], 1 - range[0]] : range;
    const cut = (points: readonly Position[]) =>
      slicePoints(
        points,
        isAcross ? "x" : "y",
        start + from * (end - start) - OVERLAP,
        start + to * (end - start) + OVERLAP,
      );
    return {
      ...piece,
      outer: getPolygon(cut(outer)),
      holes: holes.map(cut).flatMap((points) => (points.length < 3 ? [] : [getPolygon(points)])),
    };
  });
}

/** Cuts an outline into parts that go along it. */
function splitStroke<T extends MorphPiece>(piece: T, others: readonly MorphPiece[]): T[] {
  const count = others.length;
  const measured = new MeasuredContour(piece.outer);
  const targets = getRelativePoints(others.map((other) => getCenter(getPieceEdges(other))));
  const { isClosed } = piece.outer;

  let best = { cost: Infinity, start: 0, isBackward: false };
  for (const isBackward of [false, true]) {
    for (let i = 0; i < (isClosed ? STARTS : 1); i++) {
      const start = i / STARTS;
      const middles = targets.map((_, index) => {
        const place = (isBackward ? count - 1 - index : index) + 0.5;
        return measured.getPoint((start + place / count) % 1);
      });
      const cost = getRelativePoints(middles).reduce(
        (sum, point, index) => sum + getDistance(point, targets[index]!) ** 2,
        0,
      );
      if (cost < best.cost - 1e-9) {
        best = { cost, start, isBackward };
      }
    }
  }

  const contour = isClosed ? new MeasuredContour(measured.startAt(best.start)) : measured;
  return others.map((_, index) => {
    const place = best.isBackward ? count - 1 - index : index;
    const curves = contour.slice(place / count, (place + 1) / count);
    return { ...piece, outer: { curves, isClosed: false } };
  });
}

/** Returns points as if the box around them went from -1 to 1. */
function getRelativePoints(points: readonly Position[]): Position[] {
  const edges = getEdges(points);
  const { x, y } = getCenter(edges);
  const size = Math.max(edges[2] - edges[0], edges[3] - edges[1]) / 2 || 1;
  return points.map((point) => ({ x: (point.x - x) / size, y: (point.y - y) / size }));
}

/** Returns enough points along an outline that straight lines between them look the same. */
function getOutlinePoints(contour: Contour): Position[] {
  return contour.curves.flatMap((curve) => {
    const steps = isStraight(curve) ? 1 : 12;
    const measured = new MeasuredContour({ curves: [curve], isClosed: false });
    return measured.getPoints(steps + 1).slice(0, -1);
  });
}

function isStraight([a, b, c, d]: Curve): boolean {
  const length = getDistance(a, d);
  return Math.abs(getDistance(a, b) + getDistance(b, c) + getDistance(c, d) - length) < 0.01;
}

function getPolygon(points: readonly Position[]): Contour {
  const [first = { x: 0, y: 0 }] = points;
  return {
    curves: points.map((point, index) => getLine(point, points[index + 1] ?? first)),
    isClosed: true,
  };
}

/** Returns the part of a polygon between two positions, with straight sides where it's cut. */
function slicePoints(
  points: readonly Position[],
  axis: "x" | "y",
  from: number,
  to: number,
): Position[] {
  const cut = (list: readonly Position[], at: number, side: 1 | -1) =>
    list.flatMap((point, index) => {
      const next = list[(index + 1) % list.length]!;
      const [distance, nextDistance] = [(point[axis] - at) * side, (next[axis] - at) * side];
      const kept = distance >= 0 ? [point] : [];
      if (distance >= 0 === nextDistance >= 0) {
        return kept;
      }
      const amount = distance / (distance - nextDistance);
      return [
        ...kept,
        {
          x: point.x + (next.x - point.x) * amount,
          y: point.y + (next.y - point.y) * amount,
        },
      ];
    });
  return cut(cut(points, from, 1), to, -1);
}
