import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import { isComputedObject } from "../../computed/defineObject";
import type { ExpandOptions } from "../../computed/expandComputedObject";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { Group } from "../../objects/Group";
import { Rectangle } from "../../objects/Rectangle";
import type { MatchTransition } from "../../transitions/MatchTransition";
import { Animate } from "../../types/Animate";
import { BoundingBox } from "../../types/BoundingBox";
import { ObjectType } from "../../types/ObjectType";
import { Slide } from "../../types/Slide";
import { UnitSlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { Update } from "../../types/Update";
import { interpolateColor } from "../interpolate/interpolateColor";
import { interpolateNumber } from "../interpolate/interpolateNumber";
import { getGroupLayout, getObjectBounds } from "../layout/getObjectBounds";
import { getObjectChildren } from "../presentation/getObjectChildren";
import { getUnresolvedObjectState } from "../presentation/getObjectState";
import { copyObjects, ObjectCopy, replaceObjectsInCopy } from "./copyObjects";
import { areValuesAlike, UNSEEN_KEYS } from "./isAlike";
import { getContentLists, matchObjects, ObjectMatches } from "./matchObjects";

/** How long objects that are only on one slide take to fade, as a fraction of the transition. */
const FADE_FRACTION = 0.6;

/** Properties that some objects animate their own way, though they can't always be blended. */
const CONTENT_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  [ObjectType.TEXT]: new Set(["text", "value", "format", "length", "paragraphs"]),
  [ObjectType.EQUATION]: new Set(["latex", "display", "typesetter"]),
  // The size that an image leaves out comes from its file
  [ObjectType.IMAGE]: new Set(["width", "height"]),
  // A web view that's on both slides keeps running, so its HTML stays the same
  [ObjectType.WEB_VIEW]: new Set([
    ...["layer", "mount", "overflow", "pointerEvents", "poster", "releaseKeyboard", "url"],
  ]),
};

/** Objects that hold others, which can't be drawn twice to fade from one to the other. */
const CONTAINER_TYPES: ReadonlySet<string> = new Set([
  ObjectType.GROUP,
  ObjectType.MASK,
  ...Object.values(ThreeObjectType),
]);

/** Parts of a 3D model that change how it's posed, and what they are when they change nothing. */
const MODEL_PART_REST: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  [ThreeObjectType.MODEL_NODE]: {
    ...{ x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0 },
    ...{ scale: 1, scaleX: 1, scaleY: 1, scaleZ: 1 },
  },
  [ThreeObjectType.MODEL_MATERIAL]: {},
  [ThreeObjectType.MODEL_MORPH]: { weight: 0 },
};

type Props = Record<string, unknown>;

/** What's needed to measure objects. */
export type MeasureOptions = Omit<ExpandOptions, "getCurrentObject">;

/**
 * Returns a slide whose only build is the transition between two others, from the end of the first
 * to the start of the second. It's made of the second slide's objects, which start out looking like
 * the objects that they match, and copies of the first slide's objects that are leaving.
 */
export function createMatchSlide(
  from: Slide,
  to: Slide,
  transition: MatchTransition,
  options: MeasureOptions,
): Slide {
  const objectState = getUnresolvedObjectState({
    slide: from,
    buildIndex: from.animations.length,
    buildTime: null,
  });
  const { copies, originals } = copyObjects(from.objects, objectState);
  const matches = matchObjects(copies, to.objects, originals);
  const builder = new MatchBuilder(transition, matches, new Set(originals.keys()), options);
  builder.unmatchFadingChildren();
  // Copies that refer to a matched object, like a line that connects two others, follow it
  for (const copy of originals.keys()) {
    replaceObjectsInCopy(copy as ObjectCopy, (object) => matches.toByFrom.get(object) ?? object);
  }

  const objects = builder.mergeSlides(copies, to.objects);
  return Slide({ objects, animations: [builder.getAnimations()] });
}

/** Makes the animations that turn one slide into another. */
class MatchBuilder {
  /** Changes made at the start, which are listed first so that animations begin from them */
  private readonly updates: UnitSlideAnimation[] = [];
  private readonly changes: UnitSlideAnimation[] = [];
  private readonly blended = new Set<SlideObject>();
  /** Old backgrounds that stay until a new one has covered them */
  private oldBackgrounds: ReadonlySet<SlideObject> = new Set();
  private newBackground: SlideObject | null = null;
  /** Copies of the old slide's groups already hold the new slide's objects, where they matched */
  private readonly getOldObject = <T extends SlideObject>(object: T): T | undefined =>
    this.matches.fromByTo.get(object) as T | undefined;

  constructor(
    private readonly transition: MatchTransition,
    private readonly matches: ObjectMatches,
    /** Copies of the old slide's objects */
    private readonly oldObjects: ReadonlySet<SlideObject>,
    private readonly options: MeasureOptions,
  ) {}

  getAnimations(): UnitSlideAnimation[] {
    return [...this.updates, ...this.changes];
  }

  /**
   * Unmatches what's in computed objects, like a grid's items, if it would have to fade from one
   * version to another. The computed objects fade between them instead, since they draw both.
   */
  unmatchFadingChildren(): void {
    const { fromByTo, inComputed, toByFrom } = this.matches;
    for (const to of inComputed) {
      const from = fromByTo.get(to);
      if (from !== undefined) {
        this.placeByAnchor(from, to as ObjectCopy);
        if (!this.canAnimate(from, to, this.getChangedKeys(from, to))) {
          fromByTo.delete(to);
          toByFrom.delete(from);
        }
      }
    }
  }

  /** Merges the objects on two slides, which can have different backgrounds. */
  mergeSlides(from: readonly ObjectCopy[], to: readonly SlideObject[]): SlideObject[] {
    // Fading out one background and fading in another would show the presentation's background
    // color between them, so the new one fades in on top of the old one instead
    const order = this.getDrawingOrder(from, to);
    const newIndex = order.reduce(
      (last, object, index) =>
        !this.oldObjects.has(object) &&
        !this.matches.fromByTo.has(object) &&
        this.isBackground(object)
          ? index
          : last,
      -1,
    );
    const oldBackgrounds = order
      .slice(0, Math.max(0, newIndex))
      .filter((object) => this.oldObjects.has(object) && this.isBackground(object));
    if (oldBackgrounds.length > 0) {
      this.oldBackgrounds = new Set(oldBackgrounds);
      this.newBackground = order[newIndex] ?? null;
    }
    return this.merge(from, to);
  }

  /** Merges two lists of objects and animates them. */
  private merge(from: readonly ObjectCopy[], to: readonly SlideObject[]): SlideObject[] {
    return this.getDrawingOrder(from, to).flatMap((object) => {
      const partner = this.matches.fromByTo.get(object);
      if (partner !== undefined) {
        return this.blend(partner, object);
      }
      if (this.oldObjects.has(object)) {
        this.fadeOut(object);
      } else {
        this.fadeIn(object);
      }
      return [object];
    });
  }

  /**
   * Returns the objects in two lists in the order that the new slide draws them. Objects that are
   * leaving stay just above what they were above.
   */
  private getDrawingOrder(from: readonly ObjectCopy[], to: readonly SlideObject[]): SlideObject[] {
    const leavingAbove = new Map<SlideObject | null, SlideObject[]>();
    let below: SlideObject | null = null;
    for (const object of from) {
      // Lists inside copies already refer to the new slide's objects, where they matched
      const partner = this.oldObjects.has(object) ? this.matches.toByFrom.get(object) : object;
      if (partner === undefined) {
        leavingAbove.set(below, [...(leavingAbove.get(below) ?? []), object]);
      } else {
        below = partner;
      }
    }
    return [
      ...(leavingAbove.get(null) ?? []),
      ...to.flatMap((object) => [object, ...(leavingAbove.get(object) ?? [])]),
    ];
  }

  private fadeOut(object: SlideObject): void {
    const rest = MODEL_PART_REST[object.objectType];
    if (rest !== undefined) {
      this.animate(object, rest);
    } else if (!this.oldBackgrounds.has(object) && object.opacity !== 0) {
      this.fade(object, 0, 0, FADE_FRACTION);
    }
  }

  private fadeIn(object: SlideObject): void {
    const rest = MODEL_PART_REST[object.objectType];
    if (rest !== undefined) {
      this.update(object, rest);
      this.animate(object, pick(object, Object.keys(rest)));
    } else if (object.opacity !== 0) {
      this.update(object, { opacity: 0 });
      const start = object === this.newBackground ? 0 : 1 - FADE_FRACTION;
      this.fade(object, object.opacity, start, 1);
    }
  }

  /** Fades an object over part of the transition. */
  private fade(object: SlideObject, opacity: number, start: number, end: number): void {
    const { duration } = this.transition;
    const timing = { delay: duration * start, duration: duration * (end - start) };
    this.changes.push(Animate(object, { opacity }, timing));
  }

  /** Animates an object from how the one it matched looked, and returns what to draw for it. */
  private blend(from: ObjectCopy, to: SlideObject): SlideObject[] {
    if (this.blended.has(to)) {
      return [to];
    }
    this.blended.add(to);
    this.placeByAnchor(from, to as ObjectCopy);
    const end = this.fixGroupSizes(from, to);

    for (const { key, from: fromList, to: toList } of getContentLists(from, to)) {
      const merged = this.merge(fromList, toList);
      if (merged.length !== toList.length || merged.some((object, i) => object !== toList[i])) {
        this.update(to, { [key]: merged });
      }
    }
    if (isComputedObject(to)) {
      // The object itself fades whatever is only in one of its states. Others that it refers to are
      // on the slide, so they're blended there.
      for (const child of getObjectChildren(to)) {
        const partner = this.matches.fromByTo.get(child);
        if (partner !== undefined && this.matches.inComputed.has(child)) {
          this.blend(partner, child);
        }
      }
    }

    const changedKeys = this.getChangedKeys(from, end);
    if (changedKeys.length === 0) {
      return [to];
    }
    if (this.canAnimate(from, to, changedKeys)) {
      this.update(to, pick(from, changedKeys));
      this.animate(to, pick(end, changedKeys));
      return [to];
    }
    return this.crossfade(from, to, changedKeys);
  }

  /** Moves both objects together, while one fades into the other. */
  private crossfade(
    from: ObjectCopy,
    to: SlideObject,
    changedKeys: readonly string[],
  ): SlideObject[] {
    const isImage = to.objectType === ObjectType.IMAGE;
    const movingKeys = changedKeys.filter(
      (key) =>
        key !== "opacity" &&
        (canBlend(from, to, key) || (isImage && (key === "width" || key === "height"))),
    );
    // A new background covers the old one, which would otherwise let what's behind them show
    const isCovered = this.isBackground(from) && this.isBackground(to);
    this.update(to, { ...pick(from, movingKeys), opacity: 0 });
    this.animate(to, { ...pick(to, movingKeys), opacity: to.opacity });
    this.animate(from, { ...pick(to, movingKeys), ...(!isCovered && { opacity: 0 }) });
    return [from, to];
  }

  /** Returns the properties that differ between two objects, apart from lists of objects in them. */
  private getChangedKeys(from: ObjectCopy, to: SlideObject): string[] {
    const ignored = new Set(getContentLists(from, to).map(({ key }) => key));
    const isText = to.objectType === ObjectType.TEXT;
    if (isText && from.value != null && (to as ObjectCopy).value != null) {
      // Text with a value shows that instead
      ignored.add("text");
    }
    const isMatched = (a: SlideObject, b: SlideObject) => this.matches.toByFrom.get(a) === b;
    const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter(
      (key) => key !== "objectType" && !UNSEEN_KEYS.has(key) && !ignored.has(key),
    );
    const changedKeys = keys.filter(
      (key) => !areValuesAlike(from[key], (to as ObjectCopy)[key], isMatched),
    );
    // A 3D mesh's position is measured from its parent, so it's all different in another parent
    return changedKeys.includes("parent") ? keys : changedKeys;
  }

  /** Whether an object can change by itself, rather than fading from one version to another. */
  private canAnimate(from: ObjectCopy, to: SlideObject, changedKeys: readonly string[]): boolean {
    const contentKeys = CONTENT_KEYS[to.objectType];
    return (
      isComputedObject(to) ||
      CONTAINER_TYPES.has(to.objectType) ||
      changedKeys.every((key) => contentKeys?.has(key) || canBlend(from, to, key))
    );
  }

  /**
   * Positions an object by the same point of its box as the one it becomes, without moving it, so
   * that the two are in the same place when one fades into the other.
   */
  private placeByAnchor(from: ObjectCopy, to: ObjectCopy): void {
    const { x, y } = from;
    if (from.anchor === to.anchor || typeof x !== "number" || typeof y !== "number") {
      return;
    }
    const before = this.getBounds(from, this.getOldObject);
    const after = this.getBounds({ ...from, anchor: to.anchor } as SlideObject, this.getOldObject);
    if (before !== null && after !== null) {
      from.anchor = to.anchor;
      from.x = x + before.origin.x - after.origin.x;
      from.y = y + before.origin.y - after.origin.y;
    }
  }

  /**
   * Gives groups that fit their contents the sizes that they have on each slide, so that they don't
   * jump to fit what's leaving and entering too. Returns how the new group looks once it's done.
   */
  private fixGroupSizes(from: ObjectCopy, to: SlideObject): SlideObject {
    const fitsContents = [from, to].some(
      (group) =>
        (group as Partial<Group>).width === null || (group as Partial<Group>).height === null,
    );
    if (to.objectType !== ObjectType.GROUP || !fitsContents) {
      return to;
    }
    const start = this.getFixedSize(from, this.getOldObject);
    const end = this.getFixedSize(to, () => undefined);
    if (start === null || end === null) {
      return to;
    }
    Object.assign(from, start);
    this.update(to, end);
    return { ...to, ...end } as SlideObject;
  }

  /** Returns the size and position that keep a group in place without fitting its contents. */
  private getFixedSize(
    object: SlideObject,
    getCurrentObject: ExpandOptions["getCurrentObject"],
  ): Props | null {
    try {
      const group = resolveLiveProps(object) as Group;
      const { box } = getGroupLayout(group, { ...this.options, getCurrentObject });
      return {
        x: group.x - box.origin.x * group.scale * group.scaleX,
        y: group.y - box.origin.y * group.scale * group.scaleY,
        ...box.size,
      };
    } catch {
      // Drawing the group reports the error
      return null;
    }
  }

  /** Whether an object hides everything behind it on the slide. */
  private isBackground(object: SlideObject): boolean {
    const { fillColor, cornerRadius, opacity } = object as Rectangle;
    const isSolid =
      object.objectType === ObjectType.IMAGE ||
      (object.objectType === ObjectType.RECTANGLE && fillColor?.alpha === 1 && cornerRadius === 0);
    const bounds = isSolid && opacity === 1 ? this.getBounds(object) : null;
    const { width, height } = this.options.slideSize;
    return (
      bounds !== null &&
      bounds.origin.x <= 0 &&
      bounds.origin.y <= 0 &&
      bounds.origin.x + bounds.size.width >= width &&
      bounds.origin.y + bounds.size.height >= height
    );
  }

  private getBounds(
    object: SlideObject,
    getCurrentObject: ExpandOptions["getCurrentObject"] = () => undefined,
  ): BoundingBox | null {
    try {
      return getObjectBounds(resolveLiveProps(object), { ...this.options, getCurrentObject });
    } catch {
      // Drawing the object reports the error, and leaves out only that object
      return null;
    }
  }

  private update(object: SlideObject, props: Props): void {
    this.updates.push(Update(object, props));
  }

  private animate(object: SlideObject, props: Props): void {
    if (Object.keys(props).length > 0) {
      const { duration, easing } = this.transition;
      this.changes.push(Animate(object, props, { duration, easing }));
    }
  }
}

/** Whether a property can change gradually from one object's value to another's. */
function canBlend(from: SlideObject, to: SlideObject, key: string): boolean {
  const values = [from, to].map((object) => resolveLiveProps(pick(object, [key]))[key]);
  return [interpolateNumber, interpolateColor].some(({ check }) =>
    values.every((value) => check(value, key)),
  );
}

function pick(object: SlideObject, keys: readonly string[]): Props {
  return Object.fromEntries(keys.map((key) => [key, (object as ObjectCopy)[key]]));
}
