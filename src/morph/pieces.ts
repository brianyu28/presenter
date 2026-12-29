import { BoundingBox } from "../types/BoundingBox";
import { Position } from "../types/Position";
import { Paint } from "../utils/gradient/paint";
import {
  Contour,
  Edges,
  getArea,
  getDistance,
  getEdges,
  isInside,
  MeasuredContour,
  reverse,
} from "./contours";

export interface ShapeStroke {
  readonly color: Paint;
  readonly width: number;
  readonly cap: CanvasLineCap;
  readonly join: CanvasLineJoin;
  readonly miterLimit: number;
  /** Lengths of dashes and gaps, which are empty for a solid stroke */
  readonly dashes: readonly number[];
  readonly dashOffset: number;
}

export interface ShapeStyle {
  readonly fill: Paint | null;
  readonly stroke: ShapeStroke | null;
  /** How opaque its fill and stroke are together */
  readonly opacity: number;
  /** The only area that it shows in, if part of it is cut off */
  readonly clip: BoundingBox | null;
}

/** Something that was drawn, as the outlines that it's made of. */
export interface OutlinedShape extends ShapeStyle {
  readonly contours: readonly Contour[];
  readonly fillRule: CanvasFillRule;
}

/** One part of a shape that can morph by itself: an outline, and any holes in it. */
export interface MorphPiece extends ShapeStyle {
  readonly outer: Contour;
  readonly holes: readonly Contour[];
}

/** How many points stand for an outline, to find what's inside of it. */
const SAMPLES = 48;

interface PlacedContour {
  readonly contour: Contour;
  readonly points: readonly Position[];
  readonly edges: Edges;
  readonly area: number;
}

/**
 * Splits a shape into its pieces. Outer outlines all go one way around, and holes go the other, so
 * that they stay empty as they change.
 */
export function getPieces(shape: OutlinedShape): MorphPiece[] {
  const { contours, fillRule, ...style } = shape;
  const isDashed = (style.stroke?.dashes.length ?? 0) > 0;
  const placed = contours.map((contour): PlacedContour => {
    const points = getSamplePoints(contour);
    return { contour, points, edges: getEdges(points), area: getArea(points) };
  });
  if (style.fill === null) {
    return placed.map((contour) => ({
      ...style,
      outer: contour.contour.isClosed ? orient(contour, false, isDashed) : contour.contour,
      holes: [],
    }));
  }

  const isFilled = (winding: number) => (fillRule === "evenodd" ? winding % 2 : winding) !== 0;

  const outers: PlacedContour[] = [];
  const holes: PlacedContour[] = [];
  for (const candidate of placed) {
    const around = placed.filter((other) => other !== candidate && isWithin(candidate, other));
    const outside = around.reduce((sum, { area }) => sum + Math.sign(area), 0);
    const inside = outside + (Math.sign(candidate.area) || 1);
    if (!isFilled(outside)) {
      outers.push(candidate);
    } else if (!isFilled(inside)) {
      holes.push(candidate);
    } else if (style.stroke !== null) {
      // It's in the middle of a filled part, so only its stroke shows
      outers.push(candidate);
    }
  }

  const holesByOuter = new Map<PlacedContour, Contour[]>();
  for (const hole of holes) {
    const outer = outers
      .filter((other) => isWithin(hole, other))
      .reduce<PlacedContour | null>(
        (best, other) =>
          best === null || Math.abs(other.area) < Math.abs(best.area) ? other : best,
        null,
      );
    if (outer !== null) {
      const list = holesByOuter.get(outer) ?? [];
      list.push(!isDashed && hole.area > 0 ? reverse(hole.contour) : hole.contour);
      holesByOuter.set(outer, list);
    }
  }
  return outers.map((outer) => ({
    ...style,
    outer: orient(outer, style.stroke === null, isDashed),
    holes: holesByOuter.get(outer) ?? [],
  }));
}

/** Makes an outer outline go clockwise, and joins its ends if only its fill can be seen. */
function orient({ area, contour }: PlacedContour, isOnlyFilled: boolean, isDashed: boolean) {
  const { curves } = contour;
  const start = curves[0]![0];
  const end = curves.at(-1)![3];
  const joined =
    isOnlyFilled && !contour.isClosed
      ? { curves: [...curves, [end, end, start, start] as const], isClosed: true }
      : contour;
  return area < 0 && !isDashed ? reverse(joined) : joined;
}

function isWithin(inner: PlacedContour, outer: PlacedContour): boolean {
  const [left, top, right, bottom] = outer.edges;
  if (
    Math.abs(inner.area) >= Math.abs(outer.area) ||
    inner.edges[2] < left ||
    inner.edges[0] > right ||
    inner.edges[3] < top ||
    inner.edges[1] > bottom
  ) {
    return false;
  }
  // Outlines can touch each other, so one point could be on either side
  const count = inner.points.filter((point) => isInside(point, outer.points)).length;
  return count * 2 > inner.points.length;
}

export function getPieceEdges({ outer }: MorphPiece): Edges {
  return getEdges(getSamplePoints(outer));
}

/**
 * Returns a point in the solid part of a piece, for a hole that it doesn't have to shrink into. It's
 * as near as it can be to `target`, while staying away from the piece's edges. Without a fill, only
 * the edges are solid.
 */
export function findSolidPoint({ fill, holes, outer }: MorphPiece, target: Position): Position {
  const [outerPoints, ...holePoints] = [outer, ...holes].map(getSamplePoints) as [
    readonly Position[],
    ...(readonly Position[])[],
  ];
  const edgePoints = [outerPoints, ...holePoints].flat();
  const nearestEdge = edgePoints.reduce((best, point) =>
    getDistance(point, target) < getDistance(best, target) ? point : best,
  );
  if (fill === null) {
    return nearestEdge;
  }
  const [left, top, right, bottom] = getEdges(outerPoints);
  const steps = 12;
  const grid = Array.from({ length: steps * steps }, (_, i) => ({
    x: left + (((i % steps) + 0.5) / steps) * (right - left),
    y: top + ((Math.floor(i / steps) + 0.5) / steps) * (bottom - top),
  }));
  // Something too thin for any of the grid to be inside it still has its edges
  let best = { point: nearestEdge, score: Infinity };
  // The target itself comes first, so that a hole can open up right where it ends up
  for (const point of [target, ...grid]) {
    if (!isInside(point, outerPoints) || holePoints.some((points) => isInside(point, points))) {
      continue;
    }
    let clearance = Infinity;
    for (const edge of edgePoints) {
      clearance = Math.min(clearance, getDistance(point, edge));
    }
    const score = getDistance(point, target) - 2 * clearance;
    if (score < best.score) {
      best = { point, score };
    }
  }
  return best.point;
}

const samplePoints = new WeakMap<Contour, readonly Position[]>();

/** Returns points along an outline, which are measured once for each outline. */
function getSamplePoints(contour: Contour): readonly Position[] {
  let points = samplePoints.get(contour);
  if (points === undefined) {
    points = new MeasuredContour(contour).getPoints(SAMPLES);
    samplePoints.set(contour, points);
  }
  return points;
}
