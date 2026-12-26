import { Path } from "../../../objects/Path";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { getPathCurves } from "./getPathCurves";
import { getPathScale } from "./getPathScale";

/** How far from a path its stroke can reach at a sharp corner, for each pixel that it's wide. */
export const MAX_CORNER_REACH = 5;

/** The corners of a box around a path in its viewbox, or `null` for a path that isn't valid. */
type Corners = readonly [start: Position, end: Position] | null;

/** The latest for each original object, so that a path that changes in every frame isn't kept. */
const latestCorners = new WeakMap<SlideObject, { path: string; corners: Corners }>();

/**
 * Returns the furthest that a path and its stroke can be drawn past its box, since its viewbox
 * doesn't have to cover all of it, or `null` for a path that isn't valid.
 */
export function getPathOverflow(path: Path, originalObject: SlideObject): number | null {
  let latest = latestCorners.get(originalObject);
  if (latest?.path !== path.path) {
    latest = { path: path.path, corners: getCorners(path.path) };
    latestCorners.set(originalObject, latest);
  }
  if (latest.corners === null) {
    return null;
  }

  const { height, strokeWidth, width } = path;
  const { scaleX, scaleY } = getPathScale(path);
  const distances = latest.corners.flatMap(({ x, y }) => [
    getDistancePast(x * scaleX, width),
    getDistancePast(y * scaleY, height),
  ]);
  const strokeReach = strokeWidth * MAX_CORNER_REACH * Math.max(Math.abs(scaleX), Math.abs(scaleY));
  return Math.max(...distances) + strokeReach;
}

/** Returns how far a point is outside of 0 to `size`, which is negative if it's flipped. */
function getDistancePast(point: number, size: number): number {
  return Math.max(0, Math.min(0, size) - point, point - Math.max(0, size));
}

function getCorners(path: string): Corners {
  const curves = getPathCurves(path);
  if (curves === null) {
    return null;
  }
  // Curves stay between their control points
  const start = { x: 0, y: 0 };
  const end = { x: 0, y: 0 };
  for (const curve of curves) {
    const points =
      curve.type === "close"
        ? []
        : curve.type === "cubic"
          ? [curve.control1, curve.control2, curve.to]
          : [curve.to];
    for (const { x, y } of points) {
      start.x = Math.min(start.x, x);
      start.y = Math.min(start.y, y);
      end.x = Math.max(end.x, x);
      end.y = Math.max(end.y, y);
    }
  }
  return [start, end];
}
