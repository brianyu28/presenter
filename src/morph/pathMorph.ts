import type { Path } from "../objects/Path";
import type { Polygon } from "../objects/Polygon";
import { Color } from "../types/Color";
import { Interpolator } from "../types/Interpolator";
import { Position } from "../types/Position";
import { isVisible } from "../utils/gradient/fill";
import { interpolate } from "../utils/interpolate/interpolate";
import type { PathCurve } from "../utils/objects/path/getPathCurves";
import { getPathCurves } from "../utils/objects/path/getPathCurves";
import {
  Contour,
  getArea,
  getContours,
  getLine,
  MeasuredContour,
  mixPoints,
  reverse,
} from "./contours";
import { matchPieces } from "./matchPieces";
import { ContourPair, pairContours } from "./pairContours";
import { getPieces, MorphPiece } from "./pieces";

const PLACEHOLDER_STROKE = {
  color: Color.BLACK,
  width: 1,
  cap: "butt",
  join: "miter",
  miterLimit: 10,
  dashes: [],
  dashOffset: 0,
} as const;

type PathMorph = (progress: number) => string;

/**
 * How many morphs are kept, since each is used for every frame that it's drawn in. It's well above
 * how many paths could morph at once, or each would be made again in every frame.
 */
const MAX_KEPT = 1000;

/** Morphs by whether they're filled, then the path that they start from, then where they end. */
const morphs = new Map<string, Map<string, PathMorph | null>>();
let keptCount = 0;

/**
 * Returns a function for the paths between two others, or `null` if either isn't a valid path.
 * `isFilled` is whether the insides of the paths show, so that holes in them stay holes.
 */
export function getPathMorph(from: string, to: string, isFilled: boolean): PathMorph | null {
  const key = `${isFilled}${from}`;
  const fromMorphs = morphs.get(key) ?? new Map<string, PathMorph | null>();
  let morph = fromMorphs.get(to);
  if (morph === undefined) {
    if (keptCount >= MAX_KEPT) {
      morphs.clear();
      keptCount = 0;
    }
    morph = createPathMorph(from, to, isFilled);
    fromMorphs.set(to, morph);
    morphs.set(key, fromMorphs);
    keptCount++;
  }
  return morph;
}

function createPathMorph(from: string, to: string, isFilled: boolean): PathMorph | null {
  const [fromSteps, toSteps] = [getPathCurves(from), getPathCurves(to)];
  if (fromSteps?.[0]?.type !== "move" || toSteps?.[0]?.type !== "move") {
    return null;
  }
  const [fromContours, toContours] = [getContours(fromSteps), getContours(toSteps)];
  if (haveSameSteps(fromSteps, toSteps) && goSameWay(fromContours, toContours)) {
    // They were written to match, so each point goes to the one in the same place in the other
    return (progress) =>
      fromSteps.map((step, index) => getStepBetween(step, toSteps[index]!, progress)).join(" ");
  }

  const [fromPieces, toPieces] = [
    getPathPieces(fromContours, isFilled),
    getPathPieces(toContours, isFilled),
  ];
  if (fromPieces.length === 0 || toPieces.length === 0) {
    return null;
  }
  // They're all drawn as one path, so copies in the same place look like one
  const pairs = matchPieces(fromPieces, toPieces, { isWhole: true }).flatMap(
    ({ contours }) => contours,
  );
  return (progress) => pairs.map((pair) => getPathBetween(pair, progress)).join(" ");
}

function haveSameSteps(from: readonly PathCurve[], to: readonly PathCurve[]): boolean {
  return from.length === to.length && from.every(({ type }, index) => type === to[index]!.type);
}

/** Whether matching outlines go around in the same direction, so they don't turn inside out. */
function goSameWay(from: readonly Contour[], to: readonly Contour[]): boolean {
  const getWay = (contour: Contour) =>
    contour.isClosed ? Math.sign(getArea(new MeasuredContour(contour).getPoints(48))) : 0;
  return (
    from.length === to.length &&
    from.every((contour, index) => getWay(contour) === getWay(to[index]!))
  );
}

function getPathPieces(contours: readonly Contour[], isFilled: boolean): MorphPiece[] {
  return getPieces({
    contours,
    fill: isFilled ? Color.BLACK : null,
    fillRule: "nonzero",
    // Only says that there could be a stroke, so that an open path isn't closed
    stroke: { ...PLACEHOLDER_STROKE },
    opacity: 1,
    clip: null,
  });
}

function getStepBetween(from: PathCurve, to: PathCurve, progress: number): string {
  if (from.type === "close" || to.type === "close") {
    return "Z";
  }
  const write = (a: Position, b: Position) => writePoint(mixPoints(a, b, progress));
  if (from.type === "cubic" && to.type === "cubic") {
    const controls = [
      write(from.control1, to.control1),
      write(from.control2, to.control2),
      write(from.to, to.to),
    ];
    return `C ${controls.join(" ")}`;
  }
  return `${from.type === "move" ? "M" : "L"} ${write(from.to, to.to)}`;
}

function getPathBetween({ from, isClosed, to }: ContourPair, progress: number): string {
  const curves = from.map((curve, index) =>
    curve.map((point, i) => writePoint(mixPoints(point, to[index]![i]!, progress))),
  );
  const steps = curves.map(([, ...points]) => `C ${points.join(" ")}`);
  return `M ${curves[0]![0]} ${steps.join(" ")}${isClosed ? " Z" : ""}`;
}

function writePoint({ x, y }: Position): string {
  return `${round(x)} ${round(y)}`;
}

function round(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

/** Returns the state of a path partway through an animation, which moves its outline. */
export function animatePath(
  object: Path,
  props: Partial<Path>,
  proportion: number,
  interpolators: Interpolator<any>[] | null,
): Path {
  const { fillColor = object.fillColor } = props;
  const isFilled = isVisible(object.fillColor) || isVisible(fillColor);
  return interpolate(object, props, proportion, [
    ...(interpolators ?? []),
    getPathInterpolator(isFilled),
  ]);
}

/** Returns the state of a polygon partway through an animation, which can add or remove corners. */
export function animatePolygon(
  object: Polygon,
  props: Partial<Polygon>,
  proportion: number,
  interpolators: Interpolator<any>[] | null,
): Polygon {
  return interpolate(object, props, proportion, [...(interpolators ?? []), interpolatePoints]);
}

/** Corners that have been paired, since an animation pairs the same ones in every frame. */
const pairedPoints = new WeakMap<readonly Position[], WeakMap<readonly Position[], ContourPair>>();

/** Moves each corner to the one in the same place in the other list, adding corners if it's short. */
const interpolatePoints: Interpolator<readonly Position[]> = {
  check: (value, propertyName): value is readonly Position[] =>
    propertyName === "points" && Array.isArray(value),
  interpolate: (from, to, proportion) => {
    if (from.length === to.length) {
      return from.map((point, index) => mixPoints(point, to[index]!, proportion));
    }
    if (from.length < 2 || to.length < 2) {
      return to;
    }
    const fromPairs = pairedPoints.get(from) ?? new WeakMap();
    pairedPoints.set(from, fromPairs);
    let pair = fromPairs.get(to);
    if (pair === undefined) {
      // Corners that go around the other way are turned around, so the polygon isn't turned inside out
      const isReversed = Math.sign(getArea(from)) !== Math.sign(getArea(to));
      const target = getPolygonContour(to);
      pair = pairContours(getPolygonContour(from), isReversed ? reverse(target) : target, {
        isFilled: true,
      });
      fromPairs.set(to, pair);
    }
    return pair.from.map(([start], index) => mixPoints(start, pair.to[index]![0], proportion));
  },
};

function getPolygonContour(points: readonly Position[]): Contour {
  return {
    curves: points.map((point, index) => getLine(point, points[(index + 1) % points.length]!)),
    isClosed: true,
  };
}

function getPathInterpolator(isFilled: boolean): Interpolator<string> {
  return {
    check: (value, propertyName): value is string =>
      propertyName === "path" && typeof value === "string",
    interpolate: (from, to, proportion) =>
      from === to ? to : (getPathMorph(from, to, isFilled)?.(proportion) ?? to),
  };
}
