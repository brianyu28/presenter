import { Color } from "../types/Color";
import { getPathCurves } from "../utils/objects/path/getPathCurves";
import { getArea, getContours, getDistance, MeasuredContour, mixPoints } from "./contours";
import { matchPieces, PieceMorph } from "./matchPieces";
import { getPieces, MorphPiece, ShapeStroke } from "./pieces";

const STROKE: ShapeStroke = {
  color: Color.BLACK,
  width: 2,
  cap: "butt",
  join: "miter",
  miterLimit: 10,
  dashes: [],
  dashOffset: 0,
};

const SQUARE = "M 0 0 H 100 V 100 H 0 Z";
const RING = `${SQUARE} M 25 25 H 75 V 75 H 25 Z`;

function toPieces(path: string, style: Partial<MorphPiece> = {}): MorphPiece[] {
  return getPieces({
    contours: getContours(getPathCurves(path)!),
    fill: Color.BLACK,
    fillRule: "evenodd",
    stroke: null,
    opacity: 1,
    clip: null,
    ...style,
  });
}

/** Returns the area that a morph fills partway through, where holes count against it. */
function getFilledArea(morphs: readonly PieceMorph[], progress: number): number {
  return morphs
    .flatMap(({ contours }) => contours)
    .reduce((sum, { from, isClosed, to }) => {
      const curves = from.map(
        (curve, i) =>
          curve.map((point, j) => mixPoints(point, to[i]![j]!, progress)) as [...typeof curve],
      );
      return sum + getArea(new MeasuredContour({ curves, isClosed }).getPoints(400));
    }, 0);
}

describe("matchPieces", () => {
  it("starts and ends with exactly the shapes that it's between", () => {
    const morphs = matchPieces(toPieces(SQUARE), toPieces("M 200 0 L 300 100 L 200 100 Z"));
    expect(getFilledArea(morphs, 0)).toBeCloseTo(10_000, -2);
    expect(getFilledArea(morphs, 1)).toBeCloseTo(5_000, -2);
  });

  it("doesn't turn shapes inside out when they're drawn in opposite directions", () => {
    const morphs = matchPieces(toPieces(SQUARE), toPieces("M 0 0 V 100 H 100 V 0 Z"));
    expect(getFilledArea(morphs, 0.5)).toBeCloseTo(10_000, -2);
  });

  it("closes holes that the other shape doesn't have", () => {
    const morphs = matchPieces(toPieces(RING), toPieces(SQUARE));
    expect(morphs).toHaveLength(1);
    expect(morphs[0]!.contours).toHaveLength(2);
    expect(getFilledArea(morphs, 0)).toBeCloseTo(7_500, -2);
    expect(getFilledArea(morphs, 1)).toBeCloseTo(10_000, -2);
  });

  it("keeps holes in the same places when both shapes have them", () => {
    const morphs = matchPieces(toPieces(RING), toPieces(RING));
    expect(getFilledArea(morphs, 0.5)).toBeCloseTo(7_500, -2);
  });

  it("cuts one shape into slices for several others", () => {
    const three = [0, 200, 400].flatMap((x) => toPieces(`M ${x} 0 h 50 v 50 h -50 Z`));
    const morphs = matchPieces(toPieces(SQUARE), three);
    expect(morphs.map(({ to }) => to)).toEqual(three);
    // The slices go slightly past each other, so that nothing shows between them
    const area = getFilledArea(morphs, 0);
    expect(area).toBeGreaterThan(10_000);
    expect(area).toBeLessThan(10_500);
  });

  it("draws a fill and a stroke once each when the shape that has them is split", () => {
    const pair = [0, 200].flatMap((x) => toPieces(`M ${x} 0 h 50 v 50 h -50 Z`));
    const morphs = matchPieces(pair, toPieces(SQUARE, { stroke: STROKE }));
    expect(morphs.filter(({ from }) => from.fill !== null)).toHaveLength(2);
    expect(morphs.filter(({ to }) => to.fill !== null)).toHaveLength(2);
    expect(morphs.filter(({ to }) => to.stroke !== null)).toHaveLength(2);
    expect(morphs.some(({ to }) => to.fill !== null && to.stroke !== null)).toBe(false);
  });

  it("opens a line up into a closed shape", () => {
    const line = toPieces("M 0 0 H 100", { fill: null, stroke: STROKE });
    const [morph] = matchPieces(line, toPieces(SQUARE, { stroke: STROKE }));
    const [contour] = morph!.contours;
    expect(contour!.isClosed).toBe(true);
    const points = contour!.from.map(([start]) => start);
    expect(points.every(({ y }) => Math.abs(y) < 1e-6)).toBe(true);
    // It goes along the line and then back
    const last = contour!.from.at(-1)![3];
    expect(getDistance(points[0]!, last)).toBeLessThan(1e-6);
  });
});
