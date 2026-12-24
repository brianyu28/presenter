import { animateWithTransitions, hasTransitions } from "../../../computed/transitions";
import type { Arrow } from "../../../objects/Arrow";
import type { Line } from "../../../objects/Line";
import { Anchor } from "../../../types/Anchor";
import { BoundingBox } from "../../../types/BoundingBox";
import type { Interpolator } from "../../../types/Interpolator";
import { ObjectType } from "../../../types/ObjectType";
import { Position } from "../../../types/Position";
import { SlideObject } from "../../../types/SlideObject";
import { interpolate } from "../../interpolate/interpolate";
import { ANCHOR_FRACTIONS } from "../../layout/getBoundingBox";

const ENDS = [
  { target: "from", keys: ["startX", "startY"] },
  { target: "to", keys: ["endX", "endY"] },
] as const;

/**
 * Where an end of a line was when it was detached, which is only worked out when the line is drawn,
 * since that's when objects can be measured.
 */
export class HeldPosition {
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
      props[target] != null || keys.some((key) => (props[key] as unknown) instanceof HeldPosition),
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
  const positions = ENDS.flatMap(({ target, keys }) => {
    const [from, to] = [
      line[target] ?? null,
      target in props ? (props[target] ?? null) : undefined,
    ];
    if (to === undefined || (from === null) === (to === null)) {
      return [];
    }
    return keys.map((key) => [key, to === null ? new HeldPosition(getStateBefore()) : 0]);
  });
  return { ...Object.fromEntries(positions), ...props };
}

/**
 * Returns the state of a line partway through an animation. If it's connected before or after, its
 * ends are blended once they're worked out, so that it can move from one object to another.
 */
export function animateLine(
  line: Line | Arrow,
  props: Partial<Line | Arrow>,
  proportion: number,
  interpolators: Interpolator<any>[] | null,
): SlideObject {
  const animate =
    isConnectedLine(line) || dependsOnObjects(props) ? animateWithTransitions : interpolate;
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

function getPoint({ origin, size }: BoundingBox, anchor: Anchor): Position {
  const { x, y } = ANCHOR_FRACTIONS[anchor];
  return Position({ x: origin.x + size.width * x, y: origin.y + size.height * y });
}

/** Returns where a line attaches to a box, as far from the box as `gap`. */
function getAttachment(box: BoundingBox, anchor: Anchor, gap: number, other: BoundingBox) {
  const { x, y } = getPoint(box, anchor);
  const center = getPoint(other, Anchor.CENTER);
  // Lines leave straight out from a side, and from the middle in the direction that they're going
  const out =
    anchor === Anchor.CENTER
      ? Position({ x: center.x - x, y: center.y - y })
      : Position({ x: ANCHOR_FRACTIONS[anchor].x - 0.5, y: ANCHOR_FRACTIONS[anchor].y - 0.5 });
  const distance = Math.hypot(out.x, out.y) || 1;
  return Position({ x: x + (gap * out.x) / distance, y: y + (gap * out.y) / distance });
}

/** Returns where a line starts and ends, given the boxes of the objects that it's attached to. */
export function getLineEnds(
  line: Line | Arrow,
  fromBox: BoundingBox | null,
  toBox: BoundingBox | null,
): Pick<Line, "startX" | "startY" | "endX" | "endY"> {
  const { startX, startY, endX, endY, fromAnchor, toAnchor } = line;
  const from = fromBox ?? BoundingBox({ origin: Position({ x: startX, y: startY }) });
  const to = toBox ?? BoundingBox({ origin: Position({ x: endX, y: endY }) });
  const [space, fromSide, toSide] = getFacingAnchors(from, to);
  // Boxes that are close together leave room for the line, so that it doesn't point backwards
  const isAutomatic = fromAnchor === null && toAnchor === null;
  const gap = isAutomatic ? Math.min(line.gap, Math.max(0, space) / 3) : line.gap;
  const start = fromBox && getAttachment(from, fromAnchor ?? fromSide, gap, to);
  const end = toBox && getAttachment(to, toAnchor ?? toSide, gap, from);
  return {
    startX: startX + (start?.x ?? 0),
    startY: startY + (start?.y ?? 0),
    endX: endX + (end?.x ?? 0),
    endY: endY + (end?.y ?? 0),
  };
}
