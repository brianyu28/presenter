import { getDistance, mix, mixPoints } from "../../morph/contours";
import { Anchor } from "../../types/Anchor";
import { BoundingBox } from "../../types/BoundingBox";
import { Color } from "../../types/Color";
import { LinearGradient } from "../../types/LinearGradient";
import { Position } from "../../types/Position";
import { getRgbStringForColor } from "../color/getRgbStringForColor";
import { clamp } from "../core/clamp";
import { interpolateColor } from "../interpolate/interpolateColor";
import { Affine, invert, transformPoint } from "../layout/affine";
import { getAnchorPoint } from "../layout/getBoundingBox";
import { blendColorStops, ColorStop, getColorStops, withEvenFades } from "./colorStops";

/** A gradient whose ends are at two points, rather than at the edges of whatever it fills. */
export interface PlacedGradient {
  readonly start: Position;
  readonly end: Position;
  readonly stops: readonly ColorStop[];
}

/** What something is drawn with, wherever it is. */
export type Paint = Color | PlacedGradient;

function isPlacedGradient(paint: Paint): paint is PlacedGradient {
  return "stops" in paint;
}

/** Places a gradient across a box, so that its first and last colors just reach the box's corners. */
export function placeGradient(gradient: LinearGradient, box: BoundingBox): PlacedGradient {
  const radians = (gradient.angle * Math.PI) / 180;
  const [x, y] = [Math.cos(radians), Math.sin(radians)];
  const reach = (Math.abs(box.size.width * x) + Math.abs(box.size.height * y)) / 2;
  const center = getAnchorPoint(box, Anchor.CENTER);
  return {
    start: { x: center.x - x * reach, y: center.y - y * reach },
    end: { x: center.x + x * reach, y: center.y + y * reach },
    stops: getColorStops(gradient),
  };
}

/** Returns the same gradient in other coordinates, even if they're stretched. */
export function transformGradient(transform: Affine, gradient: PlacedGradient): PlacedGradient {
  const inverse = invert(transform);
  if (inverse === null) {
    return gradient;
  }
  const { start, end } = gradient;
  const [dx, dy] = [end.x - start.x, end.y - start.y];
  // Stretching turns the lines that have the same color, and the gradient always goes across those
  const [a, b, c, d] = inverse;
  const [x, y] = [a * dx + b * dy, c * dx + d * dy];
  const scale = x === 0 && y === 0 ? 0 : (dx ** 2 + dy ** 2) / (x ** 2 + y ** 2);
  const newStart = transformPoint(transform, start);
  return {
    ...gradient,
    start: newStart,
    end: { x: newStart.x + x * scale, y: newStart.y + y * scale },
  };
}

/** Returns a paint as a canvas's `fillStyle` or `strokeStyle`. */
export function getPaintStyle(
  context: CanvasRenderingContext2D,
  paint: Paint,
  opacity: number,
): string | CanvasGradient {
  if (!isPlacedGradient(paint)) {
    return getRgbStringForColor(paint, opacity);
  }
  const { start, end, stops } = paint;
  const style = context.createLinearGradient(start.x, start.y, end.x, end.y);
  for (const { color, position } of withEvenFades(stops)) {
    style.addColorStop(position, getRgbStringForColor(color, opacity));
  }
  return style;
}

export function isPaintVisible(paint: Paint): boolean {
  return isPlacedGradient(paint)
    ? paint.stops.some(({ color }) => color.alpha > 0)
    : paint.alpha > 0;
}

/** Returns a paint that can't be seen, for one that's appearing or going away. */
export function getClearPaint(paint: Paint): Paint {
  return isPlacedGradient(paint)
    ? { ...paint, stops: paint.stops.map((stop) => ({ ...stop, color: clear(stop.color) })) }
    : clear(paint);
}

function clear(color: Color): Color {
  return { ...color, alpha: 0 };
}

/**
 * Returns a paint partway through becoming another, where a color can turn into a gradient. With
 * easing that goes past where they end up, gradients move that far, but colors can't.
 */
export function blendPaints(from: Paint, to: Paint, progress: number): Paint {
  const amount = clamp(progress, 0, 1);
  if (!isPlacedGradient(from) && !isPlacedGradient(to)) {
    return interpolateColor.interpolate(from, to, amount);
  }
  const [start, end] = [paintLike(from, to), paintLike(to, from)];
  return {
    ...blendLines(start, end, progress),
    stops: blendColorStops(start.stops, end.stops, amount),
  };
}

/** Turns the line that one gradient goes along into another's, since going straight could flatten it. */
function blendLines(from: PlacedGradient, to: PlacedGradient, progress: number) {
  const [fromAngle, toAngle] = [getAngle(from), getAngle(to)];
  const turn = Math.atan2(Math.sin(toAngle - fromAngle), Math.cos(toAngle - fromAngle));
  const angle = fromAngle + turn * progress;
  const reach = mix(getDistance(from.start, from.end), getDistance(to.start, to.end), progress) / 2;
  const [dx, dy] = [Math.cos(angle) * reach, Math.sin(angle) * reach];
  const { x, y } = mixPoints(getMiddle(from), getMiddle(to), progress);
  return { start: { x: x - dx, y: y - dy }, end: { x: x + dx, y: y + dy } };
}

function getAngle({ start, end }: PlacedGradient): number {
  return Math.atan2(end.y - start.y, end.x - start.x);
}

function getMiddle({ start, end }: PlacedGradient): Position {
  return mixPoints(start, end, 0.5);
}

/** Returns a paint as a gradient, which is where another one is if it's only a color. */
function paintLike(paint: Paint, other: Paint): PlacedGradient {
  if (isPlacedGradient(paint)) {
    return paint;
  }
  const { stops, ...line } = other as PlacedGradient;
  return { ...line, stops: stops.map((stop) => ({ ...stop, color: paint })) };
}
