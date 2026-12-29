import { Curve, isStraight, MeasuredContour } from "../../../morph/contours";
import { UnifiedPath2D } from "../../../renderer/browser-canvas/types/UnifiedPath2D";
import { PathWithLength } from "../../../types/PathWithLength";

/** Returns a path along some curves, which each start where the last one ends. */
export function getCurvesPath(
  curves: readonly Curve[],
  createPath: () => UnifiedPath2D,
): PathWithLength {
  const path = createPath();
  const [start] = curves[0]!;
  path.path.moveTo(start.x, start.y);
  for (const curve of curves) {
    const [, control1, control2, to] = curve;
    if (isStraight(curve)) {
      path.path.lineTo(to.x, to.y);
    } else {
      path.path.bezierCurveTo(control1.x, control1.y, control2.x, control2.y, to.x, to.y);
    }
  }
  return { path, length: measureLine(curves).length };
}

/** Curves need more steps than the outlines of shapes, since a line can be a single long one. */
const CURVED_STEPS = 32;

/** Measures curves that each start where the last one ends. */
export function measureLine(curves: readonly Curve[]): MeasuredContour {
  const steps = curves.every(isStraight) ? undefined : CURVED_STEPS;
  return new MeasuredContour({ curves, isClosed: false }, steps);
}
