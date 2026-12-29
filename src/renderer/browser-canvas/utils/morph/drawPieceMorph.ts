import { getDistance, getEdges, mix, mixPoints } from "../../../../morph/contours";
import { PieceMorph } from "../../../../morph/matchPieces";
import { ContourPair } from "../../../../morph/pairContours";
import { ShapeStroke, ShapeStyle } from "../../../../morph/pieces";
import { BoundingBox } from "../../../../types/BoundingBox";
import { Color } from "../../../../types/Color";
import { getRgbStringForColor } from "../../../../utils/color/getRgbStringForColor";
import { clamp } from "../../../../utils/core/clamp";
import { interpolateColor } from "../../../../utils/interpolate/interpolateColor";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../../types/UnifiedPath2D";
import { drawWithOpacity } from "../drawWithOpacity";

/** The miter limit halfway, when corners can be sharp enough for long spikes. */
const LEAST_MITER_LIMIT = 1.5;

/** Draws a piece partway through becoming another. */
export function drawPieceMorph(
  ctx: UnifiedCanvasContext,
  createPath2D: () => UnifiedPath2D,
  { contours, from, to }: PieceMorph,
  progress: number,
  opacity: number,
): void {
  // Outlines can go past where they end up, with easing that does, but nothing else can
  const amount = clamp(progress, 0, 1);
  const pieceOpacity = opacity * mix(from.opacity, to.opacity, amount);
  if (pieceOpacity <= 0) {
    return;
  }
  const { path } = createPath2D();
  contours.forEach((pair) => addContour(path, pair, progress));

  const fill = getFill(from, to, amount);
  const stroke = getStroke({ contours, from, to }, amount);
  const clip = getClip({ contours, from, to }, amount);
  // Holes in dashed shapes keep their direction for the dashes, so they can go around either way
  const isDashed = [from, to].some(({ stroke }) => (stroke?.dashes.length ?? 0) > 0);
  const fillRule = isDashed ? "evenodd" : "nonzero";
  const draw = ({ context }: UnifiedCanvasContext, drawnOpacity: number) => {
    context.save();
    if (clip !== null) {
      context.beginPath();
      context.rect(clip.origin.x, clip.origin.y, clip.size.width, clip.size.height);
      context.clip();
    }
    if (fill !== null) {
      context.fillStyle = getRgbStringForColor(fill, drawnOpacity);
      context.fill(path, fillRule);
    }
    if (stroke !== null) {
      context.strokeStyle = getRgbStringForColor(stroke.color, drawnOpacity);
      context.lineWidth = stroke.width;
      context.lineCap = stroke.cap;
      context.lineJoin = stroke.join;
      context.miterLimit = stroke.miterLimit;
      context.setLineDash([...stroke.dashes]);
      context.lineDashOffset = stroke.dashOffset;
      context.stroke(path);
    }
    context.restore();
  };

  if (fill === null || stroke === null) {
    draw(ctx, pieceOpacity);
  } else {
    // The fill doesn't show through the stroke
    drawWithOpacity(ctx, pieceOpacity, () => getMorphBox(contours, stroke.width), draw);
  }
}

/** Adds an outline partway through becoming another to a path. */
export function addContour(
  path: Path2D,
  { from, isClosed, to }: ContourPair,
  progress: number,
): void {
  from.forEach((curve, index) => {
    const [start, control1, control2, end] = curve.map((point, i) =>
      mixPoints(point, to[index]![i]!, progress),
    ) as [...typeof curve];
    if (index === 0) {
      path.moveTo(start.x, start.y);
    }
    path.bezierCurveTo(control1.x, control1.y, control2.x, control2.y, end.x, end.y);
  });
  if (isClosed) {
    path.closePath();
  }
}

function getFill(from: ShapeStyle, to: ShapeStyle, amount: number): Color | null {
  if (from.fill === null && to.fill === null) {
    return null;
  }
  // A fill that comes or goes has the color of the stroke that's there without it
  const start = from.fill ?? { ...(from.stroke?.color ?? to.fill!), alpha: 0 };
  const end = to.fill ?? { ...(to.stroke?.color ?? from.fill!), alpha: 0 };
  const fill = interpolateColor.interpolate(start, end, amount);
  return fill.alpha === 0 ? null : fill;
}

function getStroke({ contours, from, to }: PieceMorph, amount: number): ShapeStroke | null {
  if (from.stroke === null && to.stroke === null) {
    return null;
  }
  const [start, end] = [
    from.stroke ?? { ...to.stroke!, color: from.fill ?? to.stroke!.color, width: 0, dashes: [] },
    to.stroke ?? { ...from.stroke!, color: to.fill ?? from.stroke!.color, width: 0, dashes: [] },
  ];
  const width = mix(start.width, end.width, amount);
  if (width <= 0) {
    return null;
  }
  const nearest = amount < 0.5 ? start : end;
  return {
    color: interpolateColor.interpolate(start.color, end.color, amount),
    width,
    join: nearest.join,
    miterLimit: mix(LEAST_MITER_LIMIT, nearest.miterLimit, Math.abs(2 * amount - 1) ** 4),
    ...getDashes(contours, start, end, amount),
  };
}

/**
 * Closes the gaps between one stroke's dashes, and then opens up the ones between the other's. Dashes
 * keep their ends, since dots only have those.
 */
function getDashes(
  contours: readonly ContourPair[],
  from: ShapeStroke,
  to: ShapeStroke,
  amount: number,
): Pick<ShapeStroke, "cap" | "dashes" | "dashOffset"> {
  const areBothDashed = from.dashes.length > 0 && to.dashes.length > 0;
  const isFrom = areBothDashed ? amount < 0.5 : from.dashes.length > 0;
  const { cap, dashes, dashOffset } = isFrom ? from : to;
  if (dashes.length === 0) {
    return { cap: (amount < 0.5 ? from : to).cap, dashes, dashOffset };
  }
  const distance = isFrom ? amount : 1 - amount;
  const gap = Math.max(0, 1 - distance * (areBothDashed ? 2 : 1));
  // Dashes stay as far along the outline as they were, however long it is now
  const [fromLength, toLength] = [getLength(contours, "from"), getLength(contours, "to")];
  const own = isFrom ? fromLength : toLength;
  const scale = own === 0 ? 1 : mix(fromLength, toLength, amount) / own;
  // Each dash grows into half of the gaps on either side of it
  const growth = (1 - gap) / 2;
  const getGrowth = (index: number) =>
    (dashes.at(index - 1)! + dashes[(index + 1) % dashes.length]!) * growth;
  return {
    cap,
    dashes: dashes.map(
      (length, index) => scale * (index % 2 === 1 ? length * gap : length + getGrowth(index)),
    ),
    dashOffset: scale * (dashOffset + dashes.at(-1)! * growth),
  };
}

function getLength(contours: readonly ContourPair[], side: "from" | "to"): number {
  return contours
    .flatMap((pair) => pair[side])
    .reduce(
      (sum, [a, b, c, d]) => sum + getDistance(a, b) + getDistance(b, c) + getDistance(c, d),
      0,
    );
}

/** Returns the area that a piece shows in, which grows until all of it does if only one is cut off. */
function getClip({ contours, from, to }: PieceMorph, amount: number): BoundingBox | null {
  if (from.clip === null && to.clip === null) {
    return null;
  }
  const [start, end] = [
    from.clip ?? getSideBox(contours, "from", from.stroke?.width ?? 0),
    to.clip ?? getSideBox(contours, "to", to.stroke?.width ?? 0),
  ];
  return {
    origin: mixPoints(start.origin, end.origin, amount),
    size: {
      width: mix(start.size.width, end.size.width, amount),
      height: mix(start.size.height, end.size.height, amount),
    },
  };
}

function getSideBox(
  contours: readonly ContourPair[],
  side: "from" | "to",
  strokeWidth: number,
): BoundingBox {
  const points = contours.flatMap((pair) => pair[side].flatMap((curve) => [...curve]));
  const [left, top, right, bottom] = getEdges(points);
  // Sharp corners reach further than a stroke is wide
  const reach = strokeWidth * 5 + 1;
  return {
    origin: { x: left - reach, y: top - reach },
    size: { width: right - left + 2 * reach, height: bottom - top + 2 * reach },
  };
}

/** Returns a box that a piece stays inside of, for a layer that it's drawn in. */
export function getPieceMorphBox({ contours, from, to }: PieceMorph): BoundingBox {
  return getMorphBox(contours, Math.max(from.stroke?.width ?? 0, to.stroke?.width ?? 0));
}

/** Returns a box that a piece stays inside of, even with easing that goes past its ends. */
function getMorphBox(contours: readonly ContourPair[], strokeWidth: number): BoundingBox {
  const [from, to] = [
    getSideBox(contours, "from", strokeWidth),
    getSideBox(contours, "to", strokeWidth),
  ];
  const size = Math.max(from.size.width, from.size.height, to.size.width, to.size.height);
  // Easing can go a little way past either end
  const left = Math.min(from.origin.x, to.origin.x) - size / 2;
  const top = Math.min(from.origin.y, to.origin.y) - size / 2;
  const right = Math.max(from.origin.x + from.size.width, to.origin.x + to.size.width);
  const bottom = Math.max(from.origin.y + from.size.height, to.origin.y + to.size.height);
  return {
    origin: { x: left, y: top },
    size: { width: right + size / 2 - left, height: bottom + size / 2 - top },
  };
}
