import { Curve, getDirection } from "../../../morph/contours";
import { Arrow } from "../../../objects/Arrow";
import { Position } from "../../../types/Position";
import { measureLine } from "../line/getCurvesPath";

interface ArrowParts {
  /** The part of the arrow's curves that's drawn so far */
  readonly drawnCurves: readonly Curve[];
  readonly arrowheadPoints: Position[];
  readonly doubledArrowheadPoints: Position[];
}

export function getArrowParts(arrow: Arrow, curves: readonly Curve[]): ArrowParts {
  const { arrowheadSize, drawn, isArrowheadFilled, isDrawnFromCenter } = arrow;
  const contour = measureLine(curves);
  const start = isDrawnFromCenter ? (1 - drawn) / 2 : 0;
  const drawnCurves = drawn === 1 ? curves : contour.slice(start, start + drawn);

  const drawnLength = contour.length * drawn;
  const size = drawnLength < arrowheadSize * 2 ? drawnLength / 2 : arrowheadSize;
  const spread = isArrowheadFilled ? Math.PI / 6 : Math.PI / 4.5;
  /** Returns an arrowhead at the first of some points, which go back along the arrow from there. */
  const getArrowhead = ([tip, ...rest]: Position[]): Position[] => {
    const { x, y } = getDirection([tip!, ...rest]) ?? { x: -1, y: 0 };
    const angle = Math.atan2(y, x);
    const getCorner = (cornerAngle: number) => ({
      x: tip!.x + size * Math.cos(cornerAngle),
      y: tip!.y + size * Math.sin(cornerAngle),
    });
    return [getCorner(angle - spread), tip!, getCorner(angle + spread)];
  };
  const points = drawnCurves.flat();
  return {
    drawnCurves,
    arrowheadPoints: getArrowhead([...points].reverse()),
    doubledArrowheadPoints: getArrowhead(points),
  };
}
