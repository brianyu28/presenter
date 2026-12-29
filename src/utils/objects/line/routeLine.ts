import { Curve, getDistance, getLine, isSamePoint, mixPoints } from "../../../morph/contours";
import { LineRoute } from "../../../types/LineRoute";
import { Position } from "../../../types/Position";

/** Where a line starts or ends. */
export interface LineEnd {
  readonly position: Position;
  /** Which way the line is going there, with a length of 1, or `null` if it can go any way. */
  readonly direction: Position | null;
}

interface RouteOptions {
  readonly route: LineRoute;
  readonly start: LineEnd;
  /** Places to go through on the way */
  readonly points: readonly Position[];
  readonly end: LineEnd;
  readonly cornerRadius: number;
  /** How far an elbow goes straight out from an end before it turns back */
  readonly minimumReach: number;
}

/** How far a curve bends toward the direction of an end, compared to how far it has to go. */
const END_REACH = 0.45;
/** The same for the places that it goes through on the way. */
const MIDDLE_REACH = 1 / 3;

/** Returns the curves that a line is made of, which each start where the last one ends. */
export function routeLine(options: RouteOptions): Curve[] {
  const { cornerRadius, end, points, route, start } = options;
  switch (route) {
    case LineRoute.CURVED:
      return getSmoothCurves(options);
    case LineRoute.ELBOW:
      return joinCorners(getElbowCorners(options), cornerRadius);
    case LineRoute.STRAIGHT:
      return joinCorners([start.position, ...points, end.position], cornerRadius);
  }
}

/** Returns lines from each point to the next, with rounded corners between them. */
function joinCorners(points: readonly Position[], radius: number): Curve[] {
  const curves: Curve[] = [];
  let at = points[0]!;
  for (let i = 1; i < points.length - 1; i++) {
    const [previous, corner, next] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const turn = getTurn(subtract(corner, previous), subtract(next, corner));
    const [before, after] = [getDistance(corner, previous), getDistance(corner, next)];
    // Corners that are close together share the line between them
    const cut = Math.min(radius * Math.tan(turn / 2), before / 2, after / 2);
    if (cut <= 0) {
      curves.push(getLine(at, corner));
      at = corner;
      continue;
    }
    const [from, to] = [
      mixPoints(corner, previous, cut / before),
      mixPoints(corner, next, cut / after),
    ];
    // How far the control points of an arc are toward its corner
    const bend = ((4 / 3) * Math.tan(turn / 4)) / Math.tan(turn / 2);
    curves.push(getLine(at, from), [
      from,
      mixPoints(from, corner, bend),
      mixPoints(to, corner, bend),
      to,
    ]);
    at = to;
  }
  return [...curves, getLine(at, points.at(-1)!)];
}

function getSmoothCurves({ end, points, start }: RouteOptions): Curve[] {
  const places = [start.position, ...points, end.position];
  const directions = places.map((_, i): Position | null => {
    if (i === 0 || i === places.length - 1) {
      return i === 0 ? start.direction : end.direction;
    }
    return getUnit(subtract(places[i + 1]!, places[i - 1]!));
  });
  if (!directions.some((direction) => direction !== null)) {
    // Neither end has a side to leave from, so both go the way that's furthest
    directions.fill(getAxis(subtract(end.position, start.position)));
  }

  return places.slice(1).map((to, i): Curve => {
    const from = places[i]!;
    const distance = getDistance(from, to);
    const getControl = (index: number, side: 1 | -1) => {
      const direction = directions[index];
      const isEnd = index === 0 || index === places.length - 1;
      return (
        direction &&
        move(places[index]!, direction, side * distance * (isEnd ? END_REACH : MIDDLE_REACH))
      );
    };
    const [control1, control2] = [getControl(i, 1), getControl(i + 1, -1)];
    // An end that can go any way follows the bend at the other one
    return [
      from,
      control1 ?? mixPoints(from, control2 ?? to, END_REACH),
      control2 ?? mixPoints(to, control1 ?? from, END_REACH),
      to,
    ];
  });
}

/** Returns the points that an elbow turns at, along with its start and end. */
function getElbowCorners({ end, minimumReach, points, start }: RouteOptions): Position[] {
  const places = [start.position, ...points, end.position];
  const corners = [start.position];
  let leaving = start.direction && getAxis(start.direction);
  for (let i = 1; i < places.length; i++) {
    const [from, to] = [places[i - 1]!, places[i]!];
    const offset = subtract(to, from);
    let arriving = i === places.length - 1 ? end.direction && getAxis(end.direction) : null;
    if (arriving === null && isSamePoint(from, to)) {
      continue;
    }
    if (i > 1 && leaving !== null && dot(offset, leaving) <= 0) {
      // The line can turn as it goes through a point, rather than going past it and back
      leaving = getAcross(offset, leaving) ?? scale(leaving, -1);
    }
    if (leaving === null && arriving === null) {
      leaving = getAxis(offset);
      // With nothing in between, the ends go the same way, and it turns halfway
      arriving = places.length === 2 ? leaving : null;
    }
    leaving ??= getOtherDirection(offset, arriving!);
    arriving ??= getOtherDirection(offset, leaving);
    if (i < places.length - 1 && dot(offset, leaving) > 0) {
      // Turning on the way to a point keeps it from going straight back over itself afterward
      const onward = subtract(places[i + 1]!, to);
      const isReturning = dot(onward, arriving) < 0 && getAcross(onward, arriving) === null;
      arriving = isReturning ? leaving : arriving;
    }
    corners.push(...getTurns(from, to, leaving, arriving, minimumReach), to);
    leaving = arriving;
  }
  // Places along the way that it doesn't turn at aren't corners
  const isCorner = (
    corner: Position,
    i: number,
    { [i - 1]: previous, [i + 1]: next }: Position[],
  ) =>
    previous === undefined ||
    next === undefined ||
    getTurn(subtract(corner, previous), subtract(next, corner)) > 1e-6;
  return corners
    .filter((corner, i) => i === 0 || !isSamePoint(corners[i - 1]!, corner))
    .filter(isCorner);
}

/** Returns which way to go at one end of an elbow, for the fewest turns, given the other end's. */
function getOtherDirection(offset: Position, direction: Position): Position {
  return dot(offset, direction) > 0
    ? (getAcross(offset, direction) ?? direction)
    : scale(direction, -1);
}

/** Returns where an elbow turns between two places, going a certain way at each of them. */
function getTurns(
  from: Position,
  to: Position,
  leaving: Position,
  arriving: Position,
  minimumReach: number,
): Position[] {
  const offset = subtract(to, from);
  const ahead = dot(offset, leaving);
  const [out, back] = [move(from, leaving, minimumReach), move(to, arriving, -minimumReach)];
  switch (Math.round(dot(leaving, arriving))) {
    case 1: {
      if (ahead > 0) {
        return [move(from, leaving, ahead / 2), move(to, arriving, -ahead / 2)];
      }
      // Goes out, then back past both of them, then in
      const across = subtract(offset, scale(leaving, ahead));
      return [out, move(out, across, 0.5), move(back, across, -0.5), back];
    }
    case -1: {
      const reach = Math.max(0, ahead) + minimumReach;
      return [move(from, leaving, reach), move(to, leaving, reach - ahead)];
    }
    default:
      return ahead > 0 && dot(offset, arriving) > 0
        ? [move(from, leaving, ahead)]
        : [out, move(out, arriving, dot(subtract(back, out), arriving)), back];
  }
}

/** Returns the direction across from another one that something is in, or `null` if it's in line. */
function getAcross(offset: Position, direction: Position): Position | null {
  const across = subtract(offset, scale(direction, dot(offset, direction)));
  return isSamePoint(across, { x: 0, y: 0 }) ? null : getAxis(across);
}

/** Returns the closest direction to one that goes straight across, up or down. */
function getAxis({ x, y }: Position): Position {
  return Math.abs(x) >= Math.abs(y) ? { x: Math.sign(x) || 1, y: 0 } : { x: 0, y: Math.sign(y) };
}

/** Returns how far a line turns between two directions, in radians from 0 to π. */
function getTurn(before: Position, after: Position): number {
  return Math.abs(Math.atan2(before.x * after.y - before.y * after.x, dot(before, after)));
}

/** Returns a direction with a length of 1, or `null` if it doesn't go anywhere. */
export function getUnit(offset: Position): Position | null {
  const length = Math.hypot(offset.x, offset.y);
  return length === 0 ? null : scale(offset, 1 / length);
}

export function scale({ x, y }: Position, amount: number): Position {
  return { x: x * amount, y: y * amount };
}

function subtract(a: Position, b: Position): Position {
  return { x: a.x - b.x, y: a.y - b.y };
}

function dot(a: Position, b: Position): number {
  return a.x * b.x + a.y * b.y;
}

function move(from: Position, direction: Position, distance: number): Position {
  return { x: from.x + direction.x * distance, y: from.y + direction.y * distance };
}
