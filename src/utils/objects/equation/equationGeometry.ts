import type { Equation } from "../../../equation/Equation";
import type {
  EquationLayout,
  EquationShape,
  EquationTransform,
} from "../../../equation/types/EquationLayout";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../layout/getBoundingBox";
import { getPathCurves } from "../path/getPathCurves";

/** The edges of an area. */
export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const edgesByPath = new Map<string, Edges | null>();
const partEdgesByLayout = new WeakMap<EquationLayout, (Edges | null)[]>();

/** Returns the size that an equation is drawn at on the slide. */
export function getEquationSize(equation: Equation, layout: EquationLayout): Size {
  const scale = equation.fontSize / 1000;
  return Size({ width: layout.width * scale, height: layout.height * scale });
}

/** Returns what places a layout's shapes on the slide, where the equation is. */
export function getEquationPlacement(
  equation: Equation,
  layout: EquationLayout,
): EquationTransform {
  const { origin } = getBoundingBox(
    Position({ x: equation.x, y: equation.y }),
    equation.anchor,
    getEquationSize(equation, layout),
  );
  const scale = equation.fontSize / 1000;
  return [scale, 0, 0, scale, origin.x - layout.left * scale, origin.y - layout.top * scale];
}

/**
 * Returns the area around each of a layout's parts, or `null` for those where it isn't known, like
 * text in a system font. Curves can be a little smaller than the area around them.
 */
export function getPartEdges(layout: EquationLayout): readonly (Edges | null)[] {
  let result = partEdgesByLayout.get(layout);
  if (result === undefined) {
    result = (layout.parts ?? []).map(({ shapes }) =>
      joinEdges(shapes.map((index) => getShapeEdges(layout.shapes[index]!))),
    );
    partEdgesByLayout.set(layout, result);
  }
  return result;
}

/** Returns the area around some others, or `null` if any of them isn't known. */
export function joinEdges(areas: readonly (Edges | null)[]): Edges | null {
  if (areas.length === 0 || areas.includes(null)) {
    return null;
  }
  const known = areas as readonly Edges[];
  return {
    left: Math.min(...known.map(({ left }) => left)),
    top: Math.min(...known.map(({ top }) => top)),
    right: Math.max(...known.map(({ right }) => right)),
    bottom: Math.max(...known.map(({ bottom }) => bottom)),
  };
}

/** Returns the area around another one after a transform. */
export function transformEdges(
  { left, top, right, bottom }: Edges,
  [a, b, c, d, e, f]: EquationTransform,
): Edges {
  const corners = [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ] as const;
  const x = corners.map((corner) => a * corner[0] + c * corner[1] + e);
  const y = corners.map((corner) => b * corner[0] + d * corner[1] + f);
  return {
    left: Math.min(...x),
    top: Math.min(...y),
    right: Math.max(...x),
    bottom: Math.max(...y),
  };
}

function getShapeEdges({ clip, path, transform }: EquationShape): Edges | null {
  const edges = path === null ? null : getPathEdges(path);
  if (edges === null) {
    return null;
  }
  if (clip === undefined) {
    return transformEdges(edges, transform);
  }
  const [x, y, width, height] = clip;
  const visible: Edges = {
    left: Math.max(edges.left, x),
    top: Math.max(edges.top, y),
    right: Math.min(edges.right, x + width),
    bottom: Math.min(edges.bottom, y + height),
  };
  return transformEdges(visible, transform);
}

function getPathEdges(path: string): Edges | null {
  let edges = edgesByPath.get(path);
  if (edges === undefined) {
    const points = (getPathCurves(path) ?? []).flatMap((curve) =>
      curve.type === "close"
        ? []
        : curve.type === "cubic"
          ? [curve.control1, curve.control2, curve.to]
          : [curve.to],
    );
    edges = joinEdges(points.map(({ x, y }) => ({ left: x, top: y, right: x, bottom: y })));
    edgesByPath.set(path, edges);
  }
  return edges;
}

export function multiplyTransforms(m: EquationTransform, n: EquationTransform): EquationTransform {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
