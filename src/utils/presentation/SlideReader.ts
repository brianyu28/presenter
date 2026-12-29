import { isComputedObject } from "../../computed/defineObject";
import { expandComputedObject, ExpandOptions } from "../../computed/expandComputedObject";
import { getSides, separateTransitions } from "../../computed/transitions";
import { resolveLiveProps, resolveObjectState } from "../../live/values/resolveLiveValues";
import type { Curve } from "../../morph/contours";
import type { Arrow } from "../../objects/Arrow";
import type { Group } from "../../objects/Group";
import type { Line } from "../../objects/Line";
import { BoundingBox } from "../../types/BoundingBox";
import { ObjectType } from "../../types/ObjectType";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getAnimationSchedule } from "../animate/getAnimationSchedule";
import { animateObject } from "../animate/updateObjectStateWithAnimation";
import { Affine, IDENTITY, invert, multiply, transformBox } from "../layout/affine";
import { getObjectBounds } from "../layout/getObjectBounds";
import { blendCurves } from "../objects/line/blendCurves";
import {
  getCourseKeys,
  getCurvesBetween,
  HeldValue,
  isConnectedLine,
  placeLine,
} from "../objects/line/connectedLines";
import { getObjectPlace } from "../objects/objectKinds";
import { getObjectState } from "./getObjectState";

type GetCurrentObject = ExpandOptions["getCurrentObject"];

interface Moment {
  readonly slide: Slide;
  readonly buildIndex: number;
  readonly buildTime: number | null;
}

interface Args extends Moment, Pick<ExpandOptions, "ctx" | "imageById" | "slideSize"> {}

const SCALE_KEYS = ["scale", "scaleX", "scaleY"] as const;

/** Finds how the objects on a slide are at a moment in one of its builds, and where they are. */
export class SlideReader {
  /** Lines with the ends that were worked out, or `undefined` while they're being worked out */
  private readonly lines = new Map<SlideObject, SlideObject | undefined>();
  private readonly parents = new Map<SlideObject, SlideObject>();
  /** How to go out of each group, by how objects were read, since many lines can be in the same ones */
  private readonly outward = new Map<GetCurrentObject, Map<SlideObject, Affine>>();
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
        .map((parent) => this.getOutwardTransform(parent, getCurrentObject))
        .reduce((inner, outer) => multiply(outer, inner), IDENTITY);
    const inward = invert(getOutward(otherParents, parents));
    return inward && multiply(inward, getOutward(parents, otherParents));
  };

  /** Returns how to go from the coordinates of what's in a group to those that the group is in. */
  private getOutwardTransform(parent: SlideObject, getCurrentObject: GetCurrentObject): Affine {
    const transforms = this.outward.get(getCurrentObject) ?? new Map<SlideObject, Affine>();
    this.outward.set(getCurrentObject, transforms);
    let transform = transforms.get(parent);
    if (transform === undefined) {
      const options = { ...this.args, getCurrentObject };
      ({ transform } = getObjectPlace(getCurrentObject(parent) ?? parent, options, parent));
      transforms.set(parent, transform);
    }
    return transform;
  }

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
      const options = { ...this.args, getCurrentObject: this.getCurrentObject };
      const box = transformBox(transform, getObjectBounds(mask, options, parent)!);
      clip = clip === null ? box : intersect(clip, box);
    }
    return clip;
  };

  private disconnect(object: SlideObject, line: Line | Arrow): Line | Arrow {
    const { props, transitions } = separateTransitions(line);
    const sides = getSides(props, transitions, getCourseKeys(transitions)).flatMap(
      ({ value, weight }) => {
        const curves = this.getCurves(object, value);
        return curves === null ? [] : [{ value: curves, weight }];
      },
    );
    // There's nowhere to draw a line to an image that hasn't loaded, for example
    return sides.length === 0
      ? { ...props, from: null, to: null, opacity: 0 }
      : placeLine(props, blendCurves(sides));
  }

  /** Returns where a line goes, or `null` if it isn't known where one of its objects is. */
  private getCurves(object: SlideObject, line: Line | Arrow): readonly Curve[] | null {
    const { from, to } = line;
    const fromBounds = from && this.getBoundsForLine(from, object);
    const toBounds = to && this.getBoundsForLine(to, object);
    if ((from && fromBounds === null) || (to && toBounds === null)) {
      return null;
    }
    const placed = Object.fromEntries(
      Object.entries(line).map(([key, value]) => {
        if (!(value instanceof HeldValue)) {
          return [key, value];
        }
        const held = this.readHeld(value.objectState).getCurrentObject(object) as Line;
        return [key, held[key as keyof Line]];
      }),
    ) as Line | Arrow;
    return getCurvesBetween(placed, fromBounds, toBounds);
  }

  /** An object that grows from nothing already counts as its full size, so that lines to it stay still */
  private readonly getFullObject: GetCurrentObject = (object) => {
    const fullScales = (this.fullScales ??= getFullScales(this.args));
    const state = this.getCurrentObject(object);
    return state && { ...state, ...fullScales.get(object) };
  };

  /** Returns the box of an object that a line is connected to, in the line's coordinates. */
  private getBoundsForLine(object: SlideObject, line: SlideObject): BoundingBox | null {
    const getCurrentObject = this.getFullObject;
    try {
      const bounds = getObjectBounds(
        getCurrentObject(object) ?? resolveLiveProps(object),
        {
          ...this.args,
          getCurrentObject,
          getTransform: (other, relativeTo) =>
            this.getTransform(other, relativeTo, getCurrentObject),
        },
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
