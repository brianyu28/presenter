import type { Equation } from "../../../equation/Equation";
import type { EquationLayout, EquationPaint } from "../../../equation/types/EquationLayout";
import { getContours, mapContour } from "../../../morph/contours";
import { matchPieces } from "../../../morph/matchPieces";
import { ContourPair } from "../../../morph/pairContours";
import { getPieces, MorphPiece } from "../../../morph/pieces";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { invert, multiply } from "../../layout/affine";
import { getPathCurves } from "../path/getPathCurves";
import { getEquationPlacement } from "./equationGeometry";

/** Some parts of an equation becoming others, as outlines in the second layout's coordinates. */
export interface PartsMorph {
  /** The outlines of each piece, which are filled separately so that holes only cut their own */
  readonly pieces: readonly (readonly ContourPair[])[];
  readonly fromPaint: EquationPaint;
  readonly toPaint: EquationPaint;
}

const morphsByLayouts = new WeakMap<
  EquationLayout,
  WeakMap<EquationLayout, Map<string, PartsMorph | null>>
>();

/**
 * Returns how some parts of one layout morph into some of another's, or `null` if any of them
 * isn't a filled outline with one color and no stroke, like text in a system font. It's only worked out once for
 * each, since the layouts stay in the same place relative to each other as an equation moves.
 */
export function getPartsMorph(
  anchor: Anchor,
  from: EquationLayout,
  to: EquationLayout,
  fromParts: readonly number[],
  toParts: readonly number[],
): PartsMorph | null {
  const byTo =
    morphsByLayouts.get(from) ?? new WeakMap<EquationLayout, Map<string, PartsMorph | null>>();
  morphsByLayouts.set(from, byTo);
  const byParts = byTo.get(to) ?? new Map<string, PartsMorph | null>();
  byTo.set(to, byParts);
  const key = `${anchor}:${fromParts.join(",")}>${toParts.join(",")}`;
  let morph = byParts.get(key);
  if (morph === undefined) {
    morph = createPartsMorph(anchor, from, to, fromParts, toParts);
    byParts.set(key, morph);
  }
  return morph;
}

function createPartsMorph(
  anchor: Anchor,
  from: EquationLayout,
  to: EquationLayout,
  fromParts: readonly number[],
  toParts: readonly number[],
): PartsMorph | null {
  // Where the old layout is drawn, in the new one's coordinates, which doesn't change as the
  // equation moves or changes size
  const placed = { x: 0, y: 0, anchor, fontSize: 1000 } as Equation;
  const [fromPlacement, toPlacement] = [from, to].map((layout) =>
    getEquationPlacement(placed, layout),
  );
  const toInverse = invert(toPlacement!);
  if (toInverse === null) {
    return null;
  }
  const fromSide = getSide(from, fromParts, multiply(toInverse, fromPlacement!));
  const toSide = getSide(to, toParts, [1, 0, 0, 1, 0, 0]);
  if (fromSide === null || toSide === null) {
    return null;
  }
  const pieces = matchPieces(fromSide.pieces, toSide.pieces).map(({ contours }) => contours);
  return { pieces, fromPaint: fromSide.paint, toPaint: toSide.paint };
}

function getSide(
  layout: EquationLayout,
  parts: readonly number[],
  placement: readonly [number, number, number, number, number, number],
): { pieces: MorphPiece[]; paint: EquationPaint } | null {
  const shapes = parts.flatMap((part) => layout.parts![part]!.shapes.map((i) => layout.shapes[i]!));
  const paint = shapes[0]?.fill ?? null;
  const pieces: MorphPiece[] = [];
  for (const shape of shapes) {
    const steps = shape.path === null ? null : getPathCurves(shape.path);
    const hasStroke = shape.stroke !== null && shape.strokeWidth > 0;
    if (
      steps === null ||
      hasStroke ||
      shape.clip !== undefined ||
      shape.fill !== paint ||
      paint === null
    ) {
      return null;
    }
    const [a, b, c, d, e, f] = multiply(placement, shape.transform);
    const contours = getContours(steps).map((contour) =>
      mapContour(contour, ({ x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f })),
    );
    pieces.push(
      ...getPieces({
        contours,
        fill: Color.BLACK,
        fillRule: "nonzero",
        stroke: null,
        opacity: 1,
        clip: null,
      }),
    );
  }
  return pieces.length === 0 ? null : { pieces, paint };
}
