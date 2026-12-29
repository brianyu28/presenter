import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { BoundingBox } from "../types/BoundingBox";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { getBoundingBox } from "../utils/layout/getBoundingBox";
import {
  ComputedObject,
  ComputedObjectConstructor,
  ComputedObjectContext,
  defineObject,
  getObjectDefinition,
  isComputedObject,
  ObjectDefinition,
} from "./defineObject";
import { blend, getPresence, Weighted } from "./weighted";

/** The part of a slide that an object marks, which is either around other objects or a set box. */
export interface MarkedArea {
  /** An object on the slide to go around, or a list of them, which it follows as they change. */
  readonly around: SlideObject | readonly SlideObject[] | null;
  /** Pixels between the edges of the area and what it's around, which is 20 by default. */
  readonly gap: number;
  /** Pixels to the left and right of what it's around. If `null`, it's `gap`. */
  readonly gapX: number | null;
  /** Pixels above and below what it's around. If `null`, it's `gap`. */
  readonly gapY: number | null;

  /** Where the area is, if it isn't `around` anything. */
  readonly x: number;
  readonly y: number;
  readonly anchor: Anchor;
  readonly width: number;
  readonly height: number;
}

const DEFAULT_MARKED_AREA: MarkedArea = {
  around: null,
  gap: 20,
  gapX: null,
  gapY: null,
  x: 0,
  y: 0,
  anchor: DEFAULT_ANCHOR,
  width: 200,
  height: 200,
};

const AREA_KEYS = Object.keys(DEFAULT_MARKED_AREA) as (keyof MarkedArea)[];

/** Where the area that an object marks is now, and how visible it is. */
type MarkedBox = Pick<MarkedArea, "x" | "y" | "width" | "height"> & Pick<SlideObject, "opacity">;

interface MarkDefinition<P extends MarkedArea> extends ObjectDefinition<P> {
  readonly isMark: true;
}

/** Defines an object that marks an area, which `draw` is given the box of. */
export function defineMark<P extends MarkedArea>({
  defaults,
  draw,
  type,
}: {
  readonly type: string;
  readonly defaults: Omit<P, keyof MarkedArea>;
  readonly draw: (box: MarkedBox, object: P) => SlideObject;
}): ComputedObjectConstructor<P> {
  const definition: MarkDefinition<P> = {
    type,
    defaults: { ...DEFAULT_MARKED_AREA, ...defaults } as P,
    references: ["around"],
    draw: (object, ctx) => {
      const box = getMarkedBox(ctx);
      return box === null ? [] : [draw(box, object)];
    },
    isMark: true,
  };
  return defineObject(definition);
}

/** Whether an object marks an area, like an `Outline`. */
export function isMark(object: SlideObject): object is ComputedObject<MarkedArea> {
  return isComputedObject(object) && "isMark" in getObjectDefinition(object);
}

/** Whether where an object is comes from what it's around, rather than its own position. */
export function isAroundObjects(object: SlideObject): boolean {
  return isMark(object) && object.around !== null;
}

/**
 * Returns the box that's marked, which moves smoothly from one object to another, or to and from a
 * set box. It fades to and from nothing, like an empty list of objects. Returns `null` if it isn't
 * known, like around an image that's loading.
 */
function getMarkedBox<P extends MarkedArea>(ctx: ComputedObjectContext<P>): MarkedBox | null {
  const sides = ctx
    .layouts(AREA_KEYS, (area) => getBox(area, ctx))
    .filter((side): side is Weighted<BoundingBox> => side.value !== null && side.weight !== 0);
  return sides.length === 0
    ? null
    : {
        x: blend(sides, ({ origin }) => origin.x),
        y: blend(sides, ({ origin }) => origin.y),
        width: blend(sides, ({ size }) => size.width),
        height: blend(sides, ({ size }) => size.height),
        opacity: getPresence(sides),
      };
}

function getBox<P extends MarkedArea>(
  { anchor, around, gap, gapX, gapY, height, width, x, y }: MarkedArea,
  ctx: ComputedObjectContext<P>,
): BoundingBox | null {
  if (around === null) {
    return getBoundingBox(Position({ x, y }), anchor, Size({ width, height }));
  }
  const bounds = ctx.boundsAround(around);
  const [left, top] = [gapX ?? gap, gapY ?? gap];
  return (
    bounds &&
    BoundingBox({
      origin: Position({ x: bounds.origin.x - left, y: bounds.origin.y - top }),
      size: Size({ width: bounds.size.width + 2 * left, height: bounds.size.height + 2 * top }),
    })
  );
}
