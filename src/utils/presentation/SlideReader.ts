import { isComputedObject } from "../../computed/defineObject";
import { expandComputedObject, ExpandOptions } from "../../computed/expandComputedObject";
import { getSides, separateTransitions } from "../../computed/transitions";
import { blend } from "../../computed/weighted";
import { resolveLiveProps, resolveObjectState } from "../../live/values/resolveLiveValues";
import type { Arrow } from "../../objects/Arrow";
import type { Group } from "../../objects/Group";
import type { Line } from "../../objects/Line";
import type { Mask } from "../../objects/Mask";
import { BoundingBox } from "../../types/BoundingBox";
import { ObjectType } from "../../types/ObjectType";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getAnimationSchedule } from "../animate/getAnimationSchedule";
import { animateObject } from "../animate/updateObjectStateWithAnimation";
import { Affine, IDENTITY, invert, multiply, transformBox } from "../layout/affine";
import { getBoundingBox } from "../layout/getBoundingBox";
import { getObjectBounds } from "../layout/getObjectBounds";
import { getGroupTransform } from "../objects/group/groupLayout";
import { getLineEnds, HeldPosition, isConnectedLine } from "../objects/line/connectedLines";
import { getObjectState } from "./getObjectState";

type GetCurrentObject = ExpandOptions["getCurrentObject"];

interface Moment {
  readonly slide: Slide;
  readonly buildIndex: number;
  readonly buildTime: number | null;
}

interface Args extends Moment, Pick<ExpandOptions, "ctx" | "imageById" | "slideSize"> {}

const LINE_KEYS = [
  ...(["from", "to", "fromAnchor", "toAnchor", "gap"] as const),
  ...(["startX", "startY", "endX", "endY"] as const),
];
const SCALE_KEYS = ["scale", "scaleX", "scaleY"] as const;

/** Finds how the objects on a slide are at a moment in one of its builds, and where they are. */
export class SlideReader {
  /** Lines with the ends that were worked out, or `undefined` while they're being worked out */
  private readonly lines = new Map<SlideObject, SlideObject | undefined>();
  private readonly parents = new Map<SlideObject, SlideObject>();
  /** Readers of the slide as it was at other times, by the state that it was in */
  private readonly heldReaders = new Map<object, SlideReader>();
  private parentsFound: "none" | "groups" | "all" = "none";
  private fullScales: ReadonlyMap<SlideObject, object> | null = null;

  constructor(
    private readonly args: Args,
    private readonly objectState: ReadonlyMap<SlideObject, SlideObject> = getObjectState(args),
  ) {}

  /**
   * Returns how an object is now, or `undefined` if it isn't on the slide. A line that's connected
   * to other objects is returned as one that isn't, with its ends where they are now.
   */
  readonly getCurrentObject: GetCurrentObject = <T extends SlideObject>(object: T) => {
    const state = this.objectState.get(object);
    const line = state ?? object;
    if (isConnectedLine(line)) {
      if (!this.lines.has(object)) {
        // A line can be in a group that it's attached to, which is measured without it
        this.lines.set(object, undefined);
        this.lines.set(object, this.disconnect(object, resolveLiveProps(line as Line | Arrow)));
      }
      return this.lines.get(object) as T | undefined;
    }
    return state as T | undefined;
  };

  /**
   * Returns how to go from the coordinates that an object is in to those that another one is in, or
   * `null` if that's impossible, like when one is in a group without a size.
   */
  readonly getTransform = (
    object: SlideObject,
    relativeTo: SlideObject,
    getCurrentObject: GetCurrentObject = this.getCurrentObject,
  ): Affine | null => {
    const [parents, otherParents] = [object, relativeTo].map((child) => this.getParents(child)) as [
      SlideObject[],
      SlideObject[],
    ];
    const getOutward = (list: SlideObject[], otherList: SlideObject[]) =>
      list
        // The groups that both are in make no difference
        .filter((parent) => !otherList.includes(parent))
        .map((parent) => {
          const group = (getCurrentObject(parent) ?? parent) as Group;
          return group.objectType === ObjectType.GROUP
            ? getGroupTransform(group, { ...this.args, getCurrentObject })
            : IDENTITY;
        })
        .reduce((inner, outer) => multiply(outer, inner), IDENTITY);
    const inward = invert(getOutward(otherParents, parents));
    return inward && multiply(inward, getOutward(parents, otherParents));
  };

  /** Returns a reader of the slide's objects as they were at another time, given their state then. */
  readonly readHeld = (objectState: ReadonlyMap<SlideObject, SlideObject>): SlideReader => {
    let held = this.heldReaders.get(objectState);
    if (held === undefined) {
      // Objects that follow live values are where those put them
      const heldState = new Map(objectState);
      resolveObjectState(heldState, animateObject);
      held = new SlideReader(this.args, heldState);
      this.heldReaders.set(objectState, held);
    }
    return held;
  };

  /** Returns how opaque the groups around an object are together, besides any that another is in. */
  readonly getParentOpacity = (object: SlideObject, relativeTo: SlideObject): number => {
    const shared = this.getParents(relativeTo);
    return this.getParents(object)
      .filter((parent) => !shared.includes(parent))
      .reduce((opacity, parent) => opacity * (this.getCurrentObject(parent)?.opacity ?? 1), 1);
  };

  /**
   * Returns the box that the masks around an object cut it off at, besides any that another is in,
   * where it is for that other object. Returns `null` if no other masks cut it off.
   */
  readonly getParentClip = (object: SlideObject, relativeTo: SlideObject): BoundingBox | null => {
    const shared = this.getParents(relativeTo);
    let clip: BoundingBox | null = null;
    for (const parent of this.getParents(object)) {
      const mask = this.getCurrentObject(parent);
      const transform = this.getTransform(parent, relativeTo);
      if (shared.includes(parent) || mask?.objectType !== ObjectType.MASK || transform === null) {
        continue;
      }
      const { anchor, height, width, x, y } = mask as Mask;
      const box = transformBox(
        transform,
        getBoundingBox(Position({ x, y }), anchor, Size({ width, height })),
      );
      clip = clip === null ? box : intersect(clip, box);
    }
    return clip;
  };

  private disconnect(object: SlideObject, line: Line | Arrow): Line | Arrow {
    const { props, transitions } = separateTransitions(line);
    const free = { ...props, from: null, to: null };
    const sides = getSides(props, transitions, LINE_KEYS).flatMap(({ value, weight }) => {
      const ends = this.getEnds(object, value);
      return ends === null ? [] : [{ value: ends, weight }];
    });
    // There's nowhere to draw a line to an image that hasn't loaded, for example
    return sides.length === 0
      ? { ...free, opacity: 0 }
      : {
          ...free,
          startX: blend(sides, ({ startX }) => startX),
          startY: blend(sides, ({ startY }) => startY),
          endX: blend(sides, ({ endX }) => endX),
          endY: blend(sides, ({ endY }) => endY),
        };
  }

  private getEnds(object: SlideObject, line: Line | Arrow): ReturnType<typeof getLineEnds> | null {
    const getPosition = (key: "startX" | "startY" | "endX" | "endY"): number => {
      const position: unknown = line[key];
      if (!(position instanceof HeldPosition)) {
        return position as number;
      }
      return (this.readHeld(position.objectState).getCurrentObject(object) as Line)[key];
    };
    const { from, to } = line;
    const fromBounds = from && this.getBoundsForLine(from, object);
    const toBounds = to && this.getBoundsForLine(to, object);
    if ((from && fromBounds === null) || (to && toBounds === null)) {
      return null;
    }
    const positions = {
      ...{ startX: getPosition("startX"), startY: getPosition("startY") },
      ...{ endX: getPosition("endX"), endY: getPosition("endY") },
    };
    return getLineEnds({ ...line, ...positions }, fromBounds, toBounds);
  }

  /** Returns the box of an object that a line is connected to, in the line's coordinates. */
  private getBoundsForLine(object: SlideObject, line: SlideObject): BoundingBox | null {
    // An object that grows from nothing already counts as its full size, so that the line stays still
    const fullScales = (this.fullScales ??= getFullScales(this.args));
    const getCurrentObject: GetCurrentObject = (other) => {
      const state = this.getCurrentObject(other);
      return state && { ...state, ...fullScales.get(other) };
    };
    try {
      const bounds = getObjectBounds(
        getCurrentObject(object) ?? resolveLiveProps(object),
        { ...this.args, getCurrentObject },
        object,
      );
      const transform = this.getTransform(object, line, getCurrentObject);
      return bounds && transform && transformBox(transform, bounds);
    } catch {
      // Drawing the object reports what went wrong
      return null;
    }
  }

  /** Returns what an object is in, from the innermost to the outermost. */
  private getParents(object: SlideObject): SlideObject[] {
    const parents: SlideObject[] = [];
    for (
      let parent = this.getParent(object);
      parent !== undefined && !parents.includes(parent);
      parent = this.getParent(parent)
    ) {
      parents.push(parent);
    }
    return parents;
  }

  private getParent(object: SlideObject): SlideObject | undefined {
    if (this.args.slide.objects.includes(object)) {
      return undefined;
    }
    if (this.parentsFound === "none") {
      this.parentsFound = "groups";
      this.findParents(this.objectState.keys());
    }
    // It could also be in a group that a computed object draws, like each of a grid's items
    if (this.parentsFound === "groups" && !this.parents.has(object)) {
      this.parentsFound = "all";
      this.findParents(this.objectState.keys());
    }
    return this.parents.get(object);
  }

  private findParents(objects: Iterable<SlideObject>): void {
    for (const object of objects) {
      for (const child of this.getContents(object)) {
        if (!this.parents.has(child)) {
          this.parents.set(child, object);
          if (!this.objectState.has(child)) {
            this.findParents([child]);
          }
        }
      }
    }
  }

  private getContents(object: SlideObject): readonly SlideObject[] {
    const state = this.objectState.get(object) ?? resolveLiveProps(object);
    if (!isComputedObject(state)) {
      return (state as Partial<Group>).objects ?? [];
    }
    if (this.parentsFound !== "all") {
      return [];
    }
    try {
      return expandComputedObject(object, state, {
        ...this.args,
        getCurrentObject: (other) => this.objectState.get(other) as typeof other | undefined,
      });
    } catch {
      // Drawing the object reports what went wrong
      return [];
    }
  }
}

/** Returns the scales that objects will have once they've grown from nothing, until they have. */
function getFullScales({ slide, buildIndex, buildTime }: Moment): Map<SlideObject, object> {
  type Scales = Partial<Pick<Group, (typeof SCALE_KEYS)[number]>>;
  const scales = new Map<SlideObject, Scales>();
  const fullScales = new Map<SlideObject, Scales>();
  slide.animations.forEach((animations, index) => {
    for (const { animation, endTime } of getAnimationSchedule(animations)) {
      const { object } = animation;
      const props = animation.props as Scales;
      const isDone =
        index + 1 < buildIndex ||
        (index + 1 === buildIndex && (buildTime === null || endTime <= buildTime));
      for (const key of SCALE_KEYS.filter((key) => typeof props[key] === "number")) {
        if (isDone) {
          scales.set(object, { ...scales.get(object), [key]: props[key] });
        } else if ({ ...(object as Scales), ...scales.get(object) }[key] === 0) {
          fullScales.set(object, { [key]: props[key], ...fullScales.get(object) });
        }
      }
    }
  });
  return fullScales;
}

function intersect(a: BoundingBox, b: BoundingBox): BoundingBox {
  const left = Math.max(a.origin.x, b.origin.x);
  const top = Math.max(a.origin.y, b.origin.y);
  const right = Math.min(a.origin.x + a.size.width, b.origin.x + b.size.width);
  const bottom = Math.min(a.origin.y + a.size.height, b.origin.y + b.size.height);
  return {
    origin: { x: left, y: top },
    size: { width: Math.max(0, right - left), height: Math.max(0, bottom - top) },
  };
}
