import { getArea } from "../../../../morph/contours";
import { Position } from "../../../../types/Position";

/** How far a point can be from a straight line and still be left out, in pixels. */
const TOLERANCE = 0.25;

/** Smallest shape that's kept, in square pixels, since specks can't be seen. */
const MIN_AREA = 4;

/**
 * Returns outlines around the opaque parts of a picture, with holes going around the other way. They
 * go between pixels, as far as each one's opacity says, so they're smoother than the pixels are.
 */
export function traceContours({ data, height, width }: ImageData): Position[][] {
  // Each edge between two pixels has a number: twice the pixel's, plus 1 if it goes down
  const next = new Map<number, number>();
  const pointByEdge = new Map<number, Position>();
  const getLevel = (x: number, y: number) => data[(y * width + x) * 4 + 3]! - 127.5;

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const topLeft = getLevel(x, y);
      const topRight = getLevel(x + 1, y);
      const bottomLeft = getLevel(x, y + 1);
      const bottomRight = getLevel(x + 1, y + 1);
      const corners =
        (topLeft > 0 ? 8 : 0) |
        (topRight > 0 ? 4 : 0) |
        (bottomRight > 0 ? 2 : 0) |
        (bottomLeft > 0 ? 1 : 0);
      if (corners === 0 || corners === 15) {
        continue;
      }
      // Pixels are at their centers
      const addPoint = (side: Side): number => {
        const pixel = y * width + x;
        const [edge, point] = {
          top: () => [2 * pixel, { x: x + getCrossing(topLeft, topRight), y }] as const,
          bottom: () =>
            [
              2 * (pixel + width),
              { x: x + getCrossing(bottomLeft, bottomRight), y: y + 1 },
            ] as const,
          left: () => [2 * pixel + 1, { x, y: y + getCrossing(topLeft, bottomLeft) }] as const,
          right: () =>
            [2 * (pixel + 1) + 1, { x: x + 1, y: y + getCrossing(topRight, bottomRight) }] as const,
        }[side]();
        pointByEdge.set(edge, { x: point.x + 0.5, y: point.y + 0.5 });
        return edge;
      };
      for (const [from, to] of STEPS[corners]!) {
        next.set(addPoint(from), addPoint(to));
      }
    }
  }

  const loops: Position[][] = [];
  for (const start of next.keys()) {
    const loop: Position[] = [];
    for (let edge: number | undefined = start; edge !== undefined;) {
      loop.push(pointByEdge.get(edge)!);
      const following = next.get(edge);
      next.delete(edge);
      edge = following !== undefined && next.has(following) ? following : undefined;
    }
    if (Math.abs(getArea(loop)) >= MIN_AREA) {
      loops.push(simplifyLoop(loop));
    }
  }
  return loops;
}

type Side = "top" | "bottom" | "left" | "right";

/** Which sides an outline goes between in a square of pixels, by which of its corners are opaque. */
const STEPS: Readonly<Record<number, readonly (readonly [from: Side, to: Side])[]>> = {
  1: [["bottom", "left"]],
  2: [["right", "bottom"]],
  3: [["right", "left"]],
  4: [["top", "right"]],
  5: [
    ["top", "left"],
    ["bottom", "right"],
  ],
  6: [["top", "bottom"]],
  7: [["top", "left"]],
  8: [["left", "top"]],
  9: [["bottom", "top"]],
  10: [
    ["right", "top"],
    ["left", "bottom"],
  ],
  11: [["right", "top"]],
  12: [["left", "right"]],
  13: [["bottom", "right"]],
  14: [["left", "bottom"]],
};

/** Returns where between two pixels the level is 0. */
function getCrossing(from: number, to: number): number {
  return from / (from - to);
}

/** Leaves out points that hardly change a loop's shape. */
function simplifyLoop(loop: readonly Position[]): Position[] {
  const half = loop.length >> 1;
  return [
    ...simplify(loop.slice(0, half + 1)).slice(0, -1),
    ...simplify([...loop.slice(half), loop[0]!]).slice(0, -1),
  ];
}

function simplify(points: readonly Position[]): Position[] {
  const [first, last] = [points[0]!, points.at(-1)!];
  const [across, down] = [last.x - first.x, last.y - first.y];
  const length = Math.hypot(across, down);
  let furthest = { distance: 0, index: 0 };
  points.forEach(({ x, y }, index) => {
    const distance =
      length === 0
        ? Math.hypot(x - first.x, y - first.y)
        : Math.abs(across * (first.y - y) - (first.x - x) * down) / length;
    if (distance > furthest.distance) {
      furthest = { distance, index };
    }
  });
  if (furthest.distance <= TOLERANCE) {
    return [first, last];
  }
  return [
    ...simplify(points.slice(0, furthest.index + 1)).slice(0, -1),
    ...simplify(points.slice(furthest.index)),
  ];
}
