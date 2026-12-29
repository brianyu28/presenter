import { blend, Weighted } from "../../../computed/weighted";
import { Curve, getDistance } from "../../../morph/contours";
import { measureLine } from "./getCurvesPath";

/** Returns the curves that are between some others, which can each have a different number. */
export function blendCurves(sides: readonly Weighted<readonly Curve[]>[]): readonly Curve[] {
  if (sides.length === 1) {
    return sides[0]!.value;
  }
  const matched = matchCurves(sides.map(({ value }) => value));
  return matched[0]!.map((curve, index) => {
    const getPoint = (point: number) => {
      const points = sides.map(({ weight }, side) => ({
        value: matched[side]![index]![point]!,
        weight,
      }));
      return { x: blend(points, ({ x }) => x), y: blend(points, ({ y }) => y) };
    };
    return curve.map((_, point) => getPoint(point)) as unknown as Curve;
  });
}

/** Cuts up lists of curves where any of them has a join, so that they all have as many. */
function matchCurves(lists: readonly (readonly Curve[])[]): readonly (readonly Curve[])[] {
  if (lists.every(({ length }) => length === lists[0]!.length)) {
    return lists;
  }
  const measured = lists.map(measureLine);
  const breaks = measured
    .flatMap((contour) => contour.getBreaks())
    .sort((a, b) => a - b)
    .filter((place, i, places) => i === places.length - 1 || places[i + 1]! - place > 1e-6);
  return measured.map((contour) =>
    breaks.map((end, i) =>
      // Cutting at a join can leave a sliver of the curve on its other side
      contour
        .slice(breaks[i - 1] ?? 0, end)
        .reduce((longest, curve) => (getReach(curve) > getReach(longest) ? curve : longest)),
    ),
  );
}

function getReach([a, b, c, d]: Curve): number {
  return getDistance(a, b) + getDistance(b, c) + getDistance(c, d);
}
