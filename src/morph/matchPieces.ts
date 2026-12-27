import { Position } from "../types/Position";
import { Edges, getCenter, getDistance, getDot } from "./contours";
import { ContourPair, pairContours } from "./pairContours";
import { findSolidPoint, getPieceEdges, MorphPiece, ShapeStyle } from "./pieces";
import { splitPiece } from "./splitPiece";

/** A piece that becomes another one. */
export interface PieceMorph<T extends MorphPiece = MorphPiece> {
  readonly from: ShapeStyle;
  readonly to: T;
  /** The outer outline and then any holes */
  readonly contours: readonly ContourPair[];
}

interface MatchOptions {
  /** Whether to leave pieces whole, for several to each become all of the same one */
  readonly isWhole?: boolean;
}

/**
 * Works out how some pieces become others. They match in order. Where there are more of one than the
 * other, several pieces each become part of the same one, or the other way around.
 */
export function matchPieces<T extends MorphPiece>(
  from: readonly MorphPiece[],
  to: readonly T[],
  { isWhole = false }: MatchOptions = {},
): PieceMorph<T>[] {
  const split = isWhole ? copy : splitInto;
  if (from.length === 0) {
    return to.map((piece) => pairPieces({ ...piece, opacity: 0 }, piece));
  }
  if (from.length <= to.length) {
    return from.flatMap((piece, index) => {
      const run = getRun(to, index, from.length);
      return split(piece, run).map(({ other, part }) => pairPieces(part, other));
    });
  }
  return to.flatMap((piece, index) => {
    const run = getRun(from, index, to.length);
    return split(piece, run).map(({ other, part }) => pairPieces(other, part));
  });
}

/** Returns the items that go with one of `count` others, keeping them all in order. */
export function getRun<T>(items: readonly T[], index: number, count: number): T[] {
  return items.slice(
    Math.floor((index * items.length) / count),
    Math.floor(((index + 1) * items.length) / count),
  );
}

/** Part of a piece, and another piece that it goes with. */
interface SplitPart<T extends MorphPiece, U extends MorphPiece> {
  readonly part: T;
  readonly other: U;
}

/** Repeats a piece for each of some others, which only looks the same if they're drawn as one. */
function copy<T extends MorphPiece, U extends MorphPiece>(
  piece: T,
  others: readonly U[],
): SplitPart<T, U>[] {
  return others.map((other) => ({ part: piece, other }));
}

/**
 * Splits a piece into a part for each of some others. The fill and stroke of one with both are split
 * separately, and so are the ones that they go with, so that nothing is drawn twice.
 */
function splitInto<T extends MorphPiece, U extends MorphPiece>(
  piece: T,
  others: readonly U[],
): SplitPart<T, U>[] {
  const { fill, stroke } = piece;
  // Dashes wouldn't stay where they are along part of an outline
  if (others.length === 1 || (stroke !== null && stroke.dashes.length > 0)) {
    return copy(piece, others);
  }
  const split = (whole: T, list: readonly U[]) =>
    splitPiece(whole, list).map((part, index) => ({ part, other: list[index]! }));
  if (fill === null || stroke === null) {
    return split(piece, others);
  }
  const outline = { ...piece, fill: null, holes: [] };
  const unfilled = others.map((other) => ({ ...other, fill: null }));
  return [
    ...split(
      { ...piece, stroke: null },
      others.map((other) => ({ ...other, stroke: null })),
    ),
    ...split(outline, unfilled),
    ...piece.holes.flatMap((outer) =>
      split(
        { ...outline, outer },
        unfilled.map((other) => ({ ...other, stroke: null })),
      ),
    ),
  ];
}

function pairPieces<T extends MorphPiece>(from: MorphPiece, to: T): PieceMorph<T> {
  const options = {
    isFilled: [from, to].some(({ fill, outer }) => fill !== null && !outer.isClosed),
    isFromFixed: (from.stroke?.dashes.length ?? 0) > 0,
    isToFixed: (to.stroke?.dashes.length ?? 0) > 0,
  };
  return {
    from,
    to,
    contours: [
      pairContours(from.outer, to.outer, options),
      ...pairHoles(from, to).map(([a, b]) => pairContours(a, b, { ...options, isFilled: true })),
    ],
  };
}

/** Pairs holes that are in about the same places. Others open up from a point, or close into one. */
function pairHoles(from: MorphPiece, to: MorphPiece) {
  if (from.holes.length === 0 && to.holes.length === 0) {
    return [];
  }
  const [fromEdges, toEdges] = [getPieceEdges(from), getPieceEdges(to)];
  const locate = (holes: MorphPiece["holes"], edges: Edges) =>
    holes.map((hole) => {
      const center = getCenter(getPieceEdges({ ...from, outer: hole }));
      return { hole, center, place: getPlace(center, edges) };
    });
  const [fromHoles, toHoles] = [locate(from.holes, fromEdges), locate(to.holes, toEdges)];

  const candidates = fromHoles
    .flatMap((a) => toHoles.map((b) => ({ a, b, distance: getDistance(a.place, b.place) })))
    .sort((a, b) => a.distance - b.distance);
  const used = new Set<object>();
  const pairs = candidates.flatMap(({ a, b }) => {
    if (used.has(a) || used.has(b)) {
      return [];
    }
    used.add(a).add(b);
    return [[a.hole, b.hole] as const];
  });
  const getClosed = (piece: MorphPiece, place: Position, edges: Edges) =>
    getDot(findSolidPoint(piece, getPointAt(place, edges)));
  return [
    ...pairs,
    ...fromHoles
      .filter((hole) => !used.has(hole))
      .map(({ hole, place }) => [hole, getClosed(to, place, toEdges)] as const),
    ...toHoles
      .filter((hole) => !used.has(hole))
      .map(({ hole, place }) => [getClosed(from, place, fromEdges), hole] as const),
  ];
}

/** Returns where a point is in a box, as fractions of its size. */
function getPlace({ x, y }: Position, [left, top, right, bottom]: Edges): Position {
  return { x: (x - left) / (right - left || 1), y: (y - top) / (bottom - top || 1) };
}

function getPointAt({ x, y }: Position, [left, top, right, bottom]: Edges): Position {
  return { x: left + x * (right - left), y: top + y * (bottom - top) };
}
