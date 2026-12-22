import { Position } from "../../../types/Position";

/** A step along a path, with its points in absolute coordinates. */
export type PathCurve =
  | { readonly type: "move" | "line"; readonly to: Position }
  | {
      readonly type: "cubic";
      readonly control1: Position;
      readonly control2: Position;
      readonly to: Position;
    }
  | { readonly type: "close" };

interface ControlPoint {
  readonly type: "C" | "Q";
  readonly point: Position;
}

/** How many numbers each command of an SVG path takes. */
const ARGUMENT_COUNTS: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

const NUMBER = /^[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/i;
/** Arcs have flags, which can be written without a space after them, like the "01" in "a5 5 0 01 3 3" */
const FLAG = /^[\s,]*([01])/;

/**
 * Turns an SVG path description into moves, lines and cubic curves, which any drawing format has.
 * Returns `null` if the path isn't valid.
 */
export function getPathCurves(path: string): PathCurve[] | null {
  const curves: PathCurve[] = [];
  let at = Position({ x: 0, y: 0 });
  let start = at;
  /** The last control point of the curve before, which S and T commands mirror. */
  let control = null as ControlPoint | null;

  for (const [, letter, text] of path.matchAll(/([a-z])([^a-df-z]*)/gi)) {
    const command = letter!.toUpperCase();
    const count = ARGUMENT_COUNTS[command];
    if (count === undefined) {
      return null;
    }
    const numbers = readNumbers(text!, command === "A");
    if (numbers === null || (count === 0 ? numbers.length > 0 : numbers.length % count !== 0)) {
      return null;
    }
    if (count === 0) {
      curves.push({ type: "close" });
      at = start;
      control = null;
      continue;
    }
    if (numbers.length === 0) {
      return null;
    }

    const isRelative = letter !== command;
    for (let i = 0; i < numbers.length; i += count) {
      const from: Position = at;
      const args = numbers.slice(i, i + count);
      const point = (index: number) =>
        Position({
          x: args[index]! + (isRelative ? from.x : 0),
          y: args[index + 1]! + (isRelative ? from.y : 0),
        });
      const mirrored = (type: "C" | "Q") =>
        control?.type === type
          ? Position({ x: 2 * from.x - control.point.x, y: 2 * from.y - control.point.y })
          : from;

      let nextControl: ControlPoint | null = null;
      switch (command) {
        case "M":
          at = point(0);
          // Points after the first are lines
          curves.push({ type: i === 0 ? "move" : "line", to: at });
          if (i === 0) {
            start = at;
          }
          break;
        case "L":
          at = point(0);
          curves.push({ type: "line", to: at });
          break;
        case "H":
          at = Position({ x: args[0]! + (isRelative ? from.x : 0), y: from.y });
          curves.push({ type: "line", to: at });
          break;
        case "V":
          at = Position({ x: from.x, y: args[0]! + (isRelative ? from.y : 0) });
          curves.push({ type: "line", to: at });
          break;
        case "C":
        case "S": {
          const control1 = command === "C" ? point(0) : mirrored("C");
          const control2 = point(count - 4);
          at = point(count - 2);
          curves.push({ type: "cubic", control1, control2, to: at });
          nextControl = { type: "C", point: control2 };
          break;
        }
        case "Q":
        case "T": {
          const middle: Position = command === "Q" ? point(0) : mirrored("Q");
          at = point(count - 2);
          curves.push({
            type: "cubic",
            control1: mix(from, middle, 2 / 3),
            control2: mix(at, middle, 2 / 3),
            to: at,
          });
          nextControl = { type: "Q", point: middle };
          break;
        }
        case "A":
          at = point(5);
          curves.push(
            ...getArcCurves(from, at, args[0]!, args[1]!, args[2]!, args[3] !== 0, args[4] !== 0),
          );
          break;
      }
      control = nextControl;
    }
  }
  return curves;
}

function readNumbers(text: string, isArc: boolean): number[] | null {
  const numbers: number[] = [];
  let rest = text;
  while (/[^\s,]/.test(rest)) {
    const place = numbers.length % 7;
    const match = (isArc && (place === 3 || place === 4) ? FLAG : NUMBER).exec(rest);
    if (match === null) {
      return null;
    }
    numbers.push(Number(match[1]));
    rest = rest.slice(match[0].length);
  }
  return numbers;
}

function mix(from: Position, to: Position, amount: number): Position {
  return Position({
    x: from.x + (to.x - from.x) * amount,
    y: from.y + (to.y - from.y) * amount,
  });
}

/** Turns an arc into curves of up to a quarter turn, as the SVG specification describes. */
function getArcCurves(
  from: Position,
  to: Position,
  givenRadiusX: number,
  givenRadiusY: number,
  rotation: number,
  isLarge: boolean,
  isClockwise: boolean,
): PathCurve[] {
  let radiusX = Math.abs(givenRadiusX);
  let radiusY = Math.abs(givenRadiusY);
  if (from.x === to.x && from.y === to.y) {
    return [];
  }
  if (radiusX === 0 || radiusY === 0) {
    return [{ type: "line", to }];
  }

  const cos = Math.cos((rotation * Math.PI) / 180);
  const sin = Math.sin((rotation * Math.PI) / 180);
  const halfX = (from.x - to.x) / 2;
  const halfY = (from.y - to.y) / 2;
  const x = cos * halfX + sin * halfY;
  const y = -sin * halfX + cos * halfY;

  // Arcs too small to reach between the points are made just large enough
  const reach = (x / radiusX) ** 2 + (y / radiusY) ** 2;
  if (reach > 1) {
    radiusX *= Math.sqrt(reach);
    radiusY *= Math.sqrt(reach);
  }
  const spread = (radiusX * y) ** 2 + (radiusY * x) ** 2;
  const offset =
    Math.sqrt(Math.max(0, (radiusX * radiusY) ** 2 / spread - 1)) *
    (isLarge === isClockwise ? -1 : 1);
  const middleX = (offset * radiusX * y) / radiusY;
  const middleY = (-offset * radiusY * x) / radiusX;
  const centerX = cos * middleX - sin * middleY + (from.x + to.x) / 2;
  const centerY = sin * middleX + cos * middleY + (from.y + to.y) / 2;

  const startAngle = Math.atan2((y - middleY) / radiusY, (x - middleX) / radiusX);
  const endAngle = Math.atan2((-y - middleY) / radiusY, (-x - middleX) / radiusX);
  let sweep = endAngle - startAngle;
  if (isClockwise && sweep < 0) {
    sweep += Math.PI * 2;
  } else if (!isClockwise && sweep > 0) {
    sweep -= Math.PI * 2;
  }

  const count = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / count;
  const handle = (4 / 3) * Math.tan(step / 4);
  const place = (unitX: number, unitY: number) =>
    Position({
      x: centerX + cos * radiusX * unitX - sin * radiusY * unitY,
      y: centerY + sin * radiusX * unitX + cos * radiusY * unitY,
    });
  return Array.from({ length: count }, (_, i): PathCurve => {
    const a = startAngle + i * step;
    const b = a + step;
    return {
      type: "cubic",
      control1: place(Math.cos(a) - handle * Math.sin(a), Math.sin(a) + handle * Math.cos(a)),
      control2: place(Math.cos(b) + handle * Math.sin(b), Math.sin(b) - handle * Math.cos(b)),
      // End exactly where the path says, so that nothing drifts
      to: i === count - 1 ? to : place(Math.cos(b), Math.sin(b)),
    };
  });
}
