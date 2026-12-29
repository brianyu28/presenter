import type { Transition } from "../../../computed/defineObject";
import { animateWithTransitions, hasTransitions } from "../../../computed/transitions";
import { Curve, getDirection } from "../../../morph/contours";
import type { Arrow } from "../../../objects/Arrow";
import type { Line } from "../../../objects/Line";
import { Anchor } from "../../../types/Anchor";
import { BoundingBox } from "../../../types/BoundingBox";
import type { Interpolator } from "../../../types/Interpolator";
import { ObjectType } from "../../../types/ObjectType";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { interpolate } from "../../interpolate/interpolate";
import { ANCHOR_FRACTIONS, getAnchorPoint } from "../../layout/getBoundingBox";
import { getUnit, LineEnd, routeLine, scale } from "./routeLine";

const ENDS = [
  { target: "from", keys: ["startX", "startY"], angle: "startAngle" },
  { target: "to", keys: ["endX", "endY"], angle: "endAngle" },
] as const;

/** Properties that change where a line goes between its ends, apart from its `cornerRadius`. */
export const COURSE_KEYS = ["route", "points", "startAngle", "endAngle"] as const;

/**
 * Where an end of a line was when it was detached, or which way it was going there, which is only
 * worked out when the line is drawn, since that's when objects can be measured.
 */
export class HeldValue {
  /** How the slide's objects were, just before the line was detached */
  constructor(readonly objectState: ReadonlyMap<SlideObject, SlideObject>) {}
}

export function isLine(object: Partial<SlideObject>): object is Line | Arrow {
  return object.objectType === ObjectType.LINE || object.objectType === ObjectType.ARROW;
}

/** Whether where a line goes depends on other objects. */
export function isConnectedLine(object: SlideObject): boolean {
  return isLine(object) && (hasTransitions(object) || dependsOnObjects(object));
}

/** Whether a line, or what an animation gives it, has an end that depends on other objects. */
export function dependsOnObjects(props: Partial<Line | Arrow>): boolean {
  return ENDS.some(
    ({ target, keys }) =>
      props[target] != null || keys.some((key) => (props[key] as unknown) instanceof HeldValue),
  );
}

/**
 * Returns what an animation gives a line, with positions for ends that it attaches or detaches. One
 * that's attached goes to its object, and one that's detached stays where it is.
 */
export function getLineChange(
  line: Line | Arrow,
  props: Partial<Line | Arrow>,
  getStateBefore: () => ReadonlyMap<SlideObject, SlideObject>,
): Partial<Line | Arrow> {
  const held = () => new HeldValue(getStateBefore());
  const positions = ENDS.flatMap(({ angle, target, keys }) => {
    const [from, to] = [
      line[target] ?? null,
      target in props ? (props[target] ?? null) : undefined,
    ];
    if (to === undefined || (from === null) === (to === null)) {
      return [];
    }
    const isAngleHeld = (line[angle] as unknown) instanceof HeldValue;
    return [
      ...keys.map((key) => [key, to === null ? held() : 0]),
      // A line that's detached keeps bending the same way, unless it's given a place to go
      ...(to === null && line[angle] === null && !keys.every((key) => key in props)
        ? [[angle, held()]]
        : []),
      ...(to !== null && isAngleHeld ? [[angle, null]] : []),
    ];
  });
  return { ...Object.fromEntries(positions), ...props };
}

/**
 * Returns the state of a line partway through an animation. If it's connected before or after, or it
 * goes a different way, where it goes is blended once it's worked out, so that it can move from one
 * object to another.
 */
export function animateLine(
  line: Line | Arrow,
  props: Partial<Line | Arrow>,
  proportion: number,
  interpolators: Interpolator<any>[] | null,
): SlideObject {
  const isRerouted = COURSE_KEYS.some((key) => key in props);
  const animate =
    isRerouted || isConnectedLine(line) || dependsOnObjects(props)
      ? animateWithTransitions
      : interpolate;
  return animate(line, props, proportion, interpolators);
}

/** Returns the anchors on the sides of two boxes that face each other, and the space between them. */
function getFacingAnchors(from: BoundingBox, to: BoundingBox) {
  const spaces: [space: number, from: Anchor, to: Anchor][] = [
    [to.origin.x - from.origin.x - from.size.width, Anchor.RIGHT, Anchor.LEFT],
    [from.origin.x - to.origin.x - to.size.width, Anchor.LEFT, Anchor.RIGHT],
    [to.origin.y - from.origin.y - from.size.height, Anchor.BOTTOM, Anchor.TOP],
    [from.origin.y - to.origin.y - to.size.height, Anchor.TOP, Anchor.BOTTOM],
  ];
  return spaces.reduce((widest, side) => (side[0] > widest[0] ? side : widest));
}

/** Returns where a line attaches to a box, as far from the box as `gap`, and the way out from there. */
function getAttachment(box: BoundingBox, anchor: Anchor, gap: number, other: BoundingBox): LineEnd {
  const { x, y } = getAnchorPoint(box, anchor);
  const center = getAnchorPoint(other, Anchor.CENTER);
  // Lines leave straight out from a side, and from the middle in the direction that they're going
  const isCenter = anchor === Anchor.CENTER;
  const out = getUnit(
    isCenter
      ? { x: center.x - x, y: center.y - y }
      : { x: ANCHOR_FRACTIONS[anchor].x - 0.5, y: ANCHOR_FRACTIONS[anchor].y - 0.5 },
  );
  return {
    position: Position({ x: x + gap * (out?.x ?? 0), y: y + gap * (out?.y ?? 0) }),
    direction: isCenter ? null : out,
  };
}

/** Returns the curves of a line, given the boxes of the objects that it's attached to. */
export function getCurvesBetween(
  line: Line | Arrow,
  fromBox: BoundingBox | null,
  toBox: BoundingBox | null,
): readonly Curve[] {
  const { cornerRadius, fromAnchor, points, route, toAnchor, width } = line;
  const start = Position({ x: line.startX, y: line.startY });
  const end = Position({ x: line.endX, y: line.endY });
  const at = (origin: Position) => BoundingBox({ origin });
  const [from, to] = [fromBox ?? at(start), toBox ?? at(end)];
  // Each end faces the place that the line goes to next
  const [first = to, last = from] = [points[0], points.at(-1)].map((point) => point && at(point));
  // Boxes that are close together leave room for the line, so that it doesn't point backwards
  const isAutomatic = fromAnchor === null && toAnchor === null;
  const getGap = (space: number) =>
    isAutomatic ? Math.min(line.gap, Math.max(0, space) / 3) : line.gap;
  const attachStart = () => {
    const [space, side] = getFacingAnchors(from, first);
    return getAttachment(from, fromAnchor ?? side, getGap(space), first);
  };
  const attachEnd = () => {
    const [space, , side] = getFacingAnchors(last, to);
    return getAttachment(to, toAnchor ?? side, getGap(space), last);
  };

  const arrowheadSize = "arrowheadSize" in line ? line.arrowheadSize : 0;
  return routeLine({
    route,
    start: getLineEnd(start, fromBox && attachStart(), line.startAngle, 1),
    points,
    end: getLineEnd(end, toBox && attachEnd(), line.endAngle, -1),
    cornerRadius,
    // Leaves room for the arrowhead
    minimumReach: Math.max(8 * width, 2 * arrowheadSize, cornerRadius),
  });
}

/**
 * Returns an end of a line, which is as far from where it's attached as `offset`, if it is. A `way`
 * of -1 is for the end that the line goes into, rather than out of.
 */
function getLineEnd(
  offset: Position,
  attachment: LineEnd | null,
  angle: number | null,
  way: 1 | -1,
): LineEnd {
  const { direction, position } = attachment ?? { direction: null, position: { x: 0, y: 0 } };
  return {
    position: { x: offset.x + position.x, y: offset.y + position.y },
    direction: angle === null ? direction && scale(direction, way) : getAngleDirection(angle),
  };
}

function getAngleDirection(degrees: number): Position {
  const radians = (degrees * Math.PI) / 180;
  return { x: Math.cos(radians), y: Math.sin(radians) };
}

/** Where a line that was connected keeps its curves, once they're worked out. */
const PLACED = Symbol("presenter.placedLine");

interface PlacedLine {
  readonly curves: readonly Curve[];
  /** The line that the curves are for, since a copy of it can be somewhere else. */
  readonly line: Line | Arrow;
}

/** Properties that decide where a line goes when it isn't connected to anything. */
const PLACE_KEYS = [
  ...(["startX", "startY", "endX", "endY", "cornerRadius"] as const),
  ...COURSE_KEYS,
] as const;

/** Returns the curves that a line is made of, which each start where the last one ends. */
export function getLineCurves(line: Line | Arrow): readonly Curve[] {
  const placed = (line as { [PLACED]?: PlacedLine })[PLACED];
  return placed && PLACE_KEYS.every((key) => line[key] === placed.line[key])
    ? placed.curves
    : getCurvesBetween(line, null, null);
}

/** Returns a line that isn't connected to anything, and goes along some curves. */
export function placeLine(line: Line | Arrow, curves: readonly Curve[]): Line | Arrow {
  const points = curves.flat();
  const [start, end] = [points[0]!, points.at(-1)!];
  const placed = {
    ...line,
    ...{ from: null, to: null, startX: start.x, startY: start.y, endX: end.x, endY: end.y },
    startAngle: getStartAngle(points),
    endAngle: getStartAngle([...points].reverse()) + 180,
  };
  return { ...placed, ...{ [PLACED]: { curves, line: placed } } };
}

/** Returns the direction that a line sets off in from the first of its points, in degrees. */
function getStartAngle([start, ...rest]: readonly Position[]): number {
  const { x, y } = getDirection([start!, ...rest]) ?? { x: 1, y: 0 };
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/**
 * Returns the properties that give a line a separate course before and after they change. Angles that
 * change from one number to another turn instead.
 */
export function getCourseKeys(transitions: ReadonlyMap<string, Transition<unknown>>) {
  const isTurning = (key: string) => {
    const { from, to } = transitions.get(key) ?? {};
    return typeof from === "number" && typeof to === "number";
  };
  return [
    ...(["from", "to", "fromAnchor", "toAnchor", "gap"] as const),
    ...(["startX", "startY", "endX", "endY"] as const),
    ...COURSE_KEYS.filter((key) => !isTurning(key)),
  ];
}
