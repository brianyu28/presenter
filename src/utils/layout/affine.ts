import { BoundingBox } from "../../types/BoundingBox";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";

/** A change of coordinates, as the numbers that a canvas's `transform` takes. */
export type Affine = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** Returns the change of coordinates that does the last one first, like a canvas's does. */
export function multiply(...transforms: readonly Affine[]): Affine {
  return transforms.reduce(
    ([a, b, c, d, e, f], [a2, b2, c2, d2, e2, f2]) => [
      a * a2 + c * b2,
      b * a2 + d * b2,
      a * c2 + c * d2,
      b * c2 + d * d2,
      a * e2 + c * f2 + e,
      b * e2 + d * f2 + f,
    ],
    IDENTITY,
  );
}

/** Returns a change of coordinates that turns things clockwise around a point. */
export function rotateAround(point: Position, degrees: number): Affine {
  if (degrees === 0) {
    return IDENTITY;
  }
  // Whole turns are left out, since their sine isn't exactly 0
  const radians = ((degrees % 360) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  return aroundPoint(point, [cos, sin, -sin, cos, 0, 0]);
}

/** Returns a change of coordinates that slants things across and down, around a point. */
export function skewAround(point: Position, degreesX: number, degreesY: number): Affine {
  if (degreesX === 0 && degreesY === 0) {
    return IDENTITY;
  }
  const [across, down] = [degreesX, degreesY].map((degrees) =>
    Math.tan((degrees * Math.PI) / 180),
  ) as [number, number];
  return aroundPoint(point, [1, down, across, 1, 0, 0]);
}

/** Returns a change of coordinates that does what another does, but leaves a point where it is. */
export function aroundPoint({ x, y }: Position, transform: Affine): Affine {
  return multiply([1, 0, 0, 1, x, y], transform, [1, 0, 0, 1, -x, -y]);
}

/** Whether a change of coordinates leaves nothing to see, like a scale of 0. */
export function isFlat([a, b, c, d]: Affine): boolean {
  return a * d - b * c === 0;
}

/** Returns the change of coordinates that undoes another, or `null` if it flattens everything. */
export function invert([a, b, c, d, e, f]: Affine): Affine | null {
  const determinant = a * d - b * c;
  if (determinant === 0) {
    return null;
  }
  const [ia, ib, ic, id] = [d, -b, -c, a].map((value) => value / determinant) as [
    ...[number, number, number, number],
  ];
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)];
}

/** Returns where a point is in different coordinates. */
export function transformPoint([a, b, c, d, e, f]: Affine, { x, y }: Position): Position {
  return Position({ x: a * x + c * y + e, y: b * x + d * y + f });
}

/** Returns the box around another box in different coordinates. */
export function transformBox(transform: Affine, { origin, size }: BoundingBox) {
  const corners = [0, 1].flatMap((right) =>
    [0, 1].map((bottom) => {
      const [x, y] = [origin.x + right * size.width, origin.y + bottom * size.height];
      return transformPoint(transform, Position({ x, y }));
    }),
  );
  const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)];
  const start = Position({ x: Math.min(...xs), y: Math.min(...ys) });
  return BoundingBox({
    origin: start,
    size: Size({ width: Math.max(...xs) - start.x, height: Math.max(...ys) - start.y }),
  });
}
