import type { Equation } from "../../../../equation/Equation";
import type {
  EquationLayout,
  EquationShape,
  EquationTransform,
} from "../../../../equation/types/EquationLayout";
import { clamp } from "../../../../utils/core/clamp";
import {
  Edges,
  getEquationPlacement,
  getPartEdges,
  joinEdges,
  multiplyTransforms,
  transformEdges,
} from "../../../../utils/objects/equation/equationGeometry";
import { getEquationTransition } from "../../../../utils/objects/equation/equationTransition";
import { getEquationChange } from "../../../../utils/objects/equation/getEquationChange";
import { PartPair } from "../../../../utils/objects/equation/matchEquationParts";
import { getPartsMorph, PartsMorph } from "../../../../utils/objects/equation/morphEquationParts";
import { addContour } from "../morph/drawPieceMorph";
import type { EquationPainter } from "./EquationPainter";

/** When parts that are only in one of the equations are done fading out, or start fading in. */
const REMOVED_END = 0.4;
const ADDED_START = 0.6;

/**
 * When parts that replace others with the same key are done fading out, or start fading in, for
 * those that can't morph.
 */
const REPLACED_END = 0.6;
const REPLACING_START = 0.4;

/**
 * How far above or below others parts go to pass them, compared to the font size: at least, at most,
 * and for how far they move.
 */
const MIN_RISE = 0.6;
const MAX_RISE = 0.9;
const RISE_BY_DISTANCE = 0.15;

const IDENTITY: EquationTransform = [1, 0, 0, 1, 0, 0];

/** A layout, with where it goes on the slide. */
interface Placed {
  readonly layout: EquationLayout;
  readonly placement: EquationTransform;
}

/**
 * Draws an equation partway through changing from another. Parts that they share move from where
 * they were to where they'll be, and the rest fade.
 */
export function drawEquationTransition(
  painter: EquationPainter,
  equation: Equation,
  fromLayout: EquationLayout,
  toLayout: EquationLayout,
): void {
  const { isFade, progress } = getEquationTransition(equation)!;
  const from = { layout: fromLayout, placement: getEquationPlacement(equation, fromLayout) };
  const to = { layout: toLayout, placement: getEquationPlacement(equation, toLayout) };

  const canMatch = [fromLayout, toLayout].every(
    ({ error, parts }) => error === null && parts !== undefined,
  );
  if (isFade || !canMatch) {
    fromLayout.shapes.forEach((shape) => painter.draw(shape, from.placement, 1 - progress * 2));
    toLayout.shapes.forEach((shape) => painter.draw(shape, to.placement, progress * 2 - 1));
    return;
  }

  const change = getEquationChange(fromLayout, toLayout);
  const { added, pairs, passing, removed, replacements } = change;
  for (const part of removed) {
    drawPart(painter, from, part, IDENTITY, 1 - progress / REMOVED_END);
  }
  for (const replacement of replacements) {
    // Parts with the same key turn into each other, if they can
    const morph = getPartsMorph(
      equation.anchor,
      fromLayout,
      toLayout,
      replacement.from,
      replacement.to,
    );
    if (morph !== null) {
      drawPartsMorph(painter, morph, to.placement, progress);
      continue;
    }
    const fromCenter = getCenter(from, replacement.from);
    const toCenter = getCenter(to, replacement.to);
    const [x, y] =
      fromCenter === null || toCenter === null
        ? [0, 0]
        : [toCenter.x - fromCenter.x, toCenter.y - fromCenter.y];
    for (const part of replacement.from) {
      const movement: EquationTransform = [1, 0, 0, 1, x * progress, y * progress];
      drawPart(painter, from, part, movement, 1 - progress / REPLACED_END);
    }
    for (const part of replacement.to) {
      const movement: EquationTransform = [1, 0, 0, 1, x * (progress - 1), y * (progress - 1)];
      const opacity = (progress - REPLACING_START) / (1 - REPLACING_START);
      drawPart(painter, to, part, movement, opacity);
    }
  }
  for (const pair of pairs) {
    const side = passing.get(pair);
    const riseSize = side === undefined ? 0 : equation.fontSize * (side === "above" ? 1 : -1);
    drawPair(painter, equation, from, to, pair, progress, riseSize);
  }
  for (const part of added) {
    drawPart(painter, to, part, IDENTITY, (progress - ADDED_START) / (1 - ADDED_START));
  }
}

function drawPart(
  painter: EquationPainter,
  { layout, placement }: Placed,
  part: number,
  movement: EquationTransform,
  opacity: number,
): void {
  const transform = multiplyTransforms(movement, placement);
  for (const index of layout.parts![part]!.shapes) {
    painter.draw(layout.shapes[index]!, transform, opacity);
  }
}

/**
 * Draws a part on its way from one equation to another. To pass others, it rises on the way by about
 * `riseSize`, which is the font size, or that amount below 0 to go under them.
 */
function drawPair(
  painter: EquationPainter,
  equation: Equation,
  from: Placed,
  to: Placed,
  [fromPart, toPart]: PartPair,
  progress: number,
  riseSize: number,
): void {
  const getRise = (distance: number) =>
    riseSize === 0
      ? 0
      : Math.sin(Math.PI * clamp(progress, 0, 1)) *
        riseSize *
        Math.min(MAX_RISE, MIN_RISE + (distance / Math.abs(riseSize)) * RISE_BY_DISTANCE);
  const blend = (a: number, b: number) => a + (b - a) * progress;

  const fromShape = getOnlyShape(from, fromPart);
  const toShape = getOnlyShape(to, toPart);
  if (fromShape !== null && toShape !== null && isSameShape(fromShape, toShape)) {
    const start = multiplyTransforms(from.placement, fromShape.transform);
    const end = multiplyTransforms(to.placement, toShape.transform);
    const rise = getRise(Math.abs(end[4] - start[4]));
    const transform: EquationTransform = [
      blend(start[0], end[0]),
      blend(start[1], end[1]),
      blend(start[2], end[2]),
      blend(start[3], end[3]),
      blend(start[4], end[4]),
      blend(start[5], end[5]) - rise,
    ];
    painter.draw({ ...fromShape, transform }, IDENTITY);
    if (fromShape.fill !== toShape.fill || fromShape.stroke !== toShape.stroke) {
      // Covering the old color with the new one blends any two colors that LaTeX can have
      painter.draw({ ...toShape, transform }, IDENTITY, progress);
    }
    return;
  }

  // Lines and brackets can have different shapes at each size, so one morphs into the other
  const start = getPlacedEdges(from, fromPart);
  const end = getPlacedEdges(to, toPart);
  const morph = getPartsMorph(equation.anchor, from.layout, to.layout, [fromPart], [toPart]);
  if (morph !== null) {
    const rise = start === null || end === null ? 0 : getRise(Math.abs(end.left - start.left));
    const placement = multiplyTransforms([1, 0, 0, 1, 0, -rise], to.placement);
    drawPartsMorph(painter, morph, placement, progress);
    return;
  }
  // Or if they can't, each is stretched to fit a size in between, and one becomes the other halfway
  const isBefore = progress < 0.5;
  const shown = isBefore ? from : to;
  const shownPart = isBefore ? fromPart : toPart;
  if (start === null || end === null) {
    drawPart(painter, shown, shownPart, IDENTITY, 1);
    return;
  }
  const rise = getRise(Math.abs(end.left - start.left));
  const target: Edges = {
    left: blend(start.left, end.left),
    top: blend(start.top, end.top) - rise,
    right: blend(start.right, end.right),
    bottom: blend(start.bottom, end.bottom) - rise,
  };
  drawPart(painter, shown, shownPart, getFit(isBefore ? start : end, target), 1);
}

/** Draws some parts partway through morphing into others, with the new color covering the old. */
function drawPartsMorph(
  painter: EquationPainter,
  { fromPaint, pieces, toPaint }: PartsMorph,
  placement: EquationTransform,
  progress: number,
): void {
  for (const contours of pieces) {
    const path = painter.createPath();
    contours.forEach((pair) => addContour(path, pair, progress));
    painter.fillPath(path, fromPaint, placement);
    if (fromPaint !== toPaint) {
      painter.fillPath(path, toPaint, placement, clamp(progress, 0, 1));
    }
  }
}

function getOnlyShape({ layout }: Placed, part: number): EquationShape | null {
  const [index, ...others] = layout.parts![part]!.shapes;
  return index !== undefined && others.length === 0 ? layout.shapes[index]! : null;
}

function isSameShape(a: EquationShape, b: EquationShape): boolean {
  const hasSameContent =
    a.text !== null ? a.text.content === b.text?.content : a.path !== null && a.path === b.path;
  return hasSameContent && a.clip === undefined && b.clip === undefined;
}

function getPlacedEdges({ layout, placement }: Placed, part: number): Edges | null {
  const edges = getPartEdges(layout)[part] ?? null;
  return edges && transformEdges(edges, placement);
}

function getCenter(placed: Placed, parts: readonly number[]): { x: number; y: number } | null {
  const edges = joinEdges(parts.map((part) => getPlacedEdges(placed, part)));
  return edges && { x: (edges.left + edges.right) / 2, y: (edges.top + edges.bottom) / 2 };
}

/** Returns what stretches one area to another. Lines have no thickness to stretch. */
function getFit(from: Edges, to: Edges): EquationTransform {
  const width = from.right - from.left;
  const height = from.bottom - from.top;
  const scaleX = width > 0 ? (to.right - to.left) / width : 1;
  const scaleY = height > 0 ? (to.bottom - to.top) / height : 1;
  return [scaleX, 0, 0, scaleY, to.left - from.left * scaleX, to.top - from.top * scaleY];
}
