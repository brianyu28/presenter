import { Morph } from "../../animations/Morph";
import { isComputedObject } from "../../computed/defineObject";
import type { ExpandOptions } from "../../computed/expandComputedObject";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { Group } from "../../objects/Group";
import type { Image } from "../../objects/Image";
import { Rectangle } from "../../objects/Rectangle";
import type { Video } from "../../objects/Video";
import type { MatchTransition } from "../../transitions/MatchTransition";
import { Animate } from "../../types/Animate";
import { BoundingBox } from "../../types/BoundingBox";
import { Easing } from "../../types/Easing";
import { Fill } from "../../types/Fill";
import { ObjectType } from "../../types/ObjectType";
import { Slide } from "../../types/Slide";
import { UnitSlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { Update } from "../../types/Update";
import { isOpaque } from "../gradient/fill";
import { interpolateFill } from "../interpolate/interpolateFill";
import { interpolateNumber } from "../interpolate/interpolateNumber";
import { getObjectBounds } from "../layout/getObjectBounds";
import { getGroupLayout, type HeldGroup } from "../objects/group/groupLayout";
import { HeldValue } from "../objects/line/connectedLines";
import { getObjectKind } from "../objects/objectKinds";
import { getHiddenStarts } from "../presentation/getHiddenStarts";
import { getObjectChildren, getReferenceKeys } from "../presentation/getObjectChildren";
import { getUnresolvedObjectState } from "../presentation/getObjectState";
import { SlideReader } from "../presentation/SlideReader";
import { copyObjects, ObjectCopy, replaceObjectsInCopy } from "./copyObjects";
import { areValuesAlike, UNSEEN_KEYS } from "./isAlike";
import { getContentLists, matchObjects, ObjectMatches } from "./matchObjects";

/** How long objects that are only on one slide take to fade, as a fraction of the transition. */
const FADE_FRACTION = 0.6;

type Props = Record<string, unknown>;

/** What's needed to measure objects. */
type MeasureOptions = Omit<ExpandOptions, "getCurrentObject">;

export interface MatchSlideOptions extends MeasureOptions {
  /** The color behind slides without their own */
  readonly backgroundColor: Fill;
}

/**
 * Returns a slide whose only build is the transition between two others, from the end of the first
 * to the start of the second. It's made of the second slide's objects, which start out looking like
 * the objects that they match, and copies of the first slide's objects that are leaving.
 */
export function createMatchSlide(
  from: Slide,
  to: Slide,
  transition: MatchTransition,
  options: MatchSlideOptions,
): Slide {
  const objectState = getUnresolvedObjectState({
    slide: from,
    buildIndex: from.animations.length,
    buildTime: null,
  });
  const { copies, originals } = copyObjects(from.objects, objectState);
  fixHeldValues(originals, from, options);
  const matches = matchObjects(copies, to.objects, originals);
  const builder = new MatchBuilder(to, transition, matches, new Set(originals.keys()), options);
  builder.unmatchFadingChildren();
  // Copies that refer to a matched object, like a line that connects two others, follow it
  for (const copy of originals.keys()) {
    replaceObjectsInCopy(copy as ObjectCopy, (object) => matches.toByFrom.get(object) ?? object);
  }

  // A color that's covered can't be seen, so blending with it would show one that neither slide has
  const visible = [
    { slide: to, isCovered: copies.some((object) => builder.isOpaqueBackground(object)) },
    { slide: from, isCovered: to.objects.some((object) => builder.isOpaqueBackground(object)) },
  ].find(({ isCovered }) => isCovered)?.slide;
  const backgroundColor = visible && (visible.backgroundColor ?? options.backgroundColor);

  const objects = builder.mergeSlides(copies, to.objects);
  const animations = [builder.getAnimations()];
  return Slide({ animations, objects, ...(backgroundColor && { backgroundColor }) });
}

/** Gives copies of lines that were detached the positions that they had, as numbers. */
function fixHeldValues(
  originals: ReadonlyMap<SlideObject, SlideObject>,
  slide: Slide,
  options: MeasureOptions,
): void {
  const buildIndex = slide.animations.length;
  const reader = new SlideReader({ ...options, slide, buildIndex, buildTime: null });
  for (const [copy, original] of originals as ReadonlyMap<ObjectCopy, SlideObject>) {
    for (const key of Object.keys(copy).filter((key) => copy[key] instanceof HeldValue)) {
      Object.assign(copy, { [key]: (reader.getCurrentObject(original) as ObjectCopy)[key] });
    }
  }
}

/** JPEGs, which can't have clear parts. */
const OPAQUE_IMAGE = /\.jpe?g($|[?#])|^data:image\/jpeg/i;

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

  /** The new slide's objects that start out differently from how they're written */
  private readonly hiddenStarts: ReadonlyMap<SlideObject, Partial<SlideObject>>;

  constructor(
    slide: Slide,
    private readonly transition: MatchTransition,
    private readonly matches: ObjectMatches,
    /** Copies of the old slide's objects */
    private readonly oldObjects: ReadonlySet<SlideObject>,
    private readonly options: MeasureOptions,
  ) {
    this.hiddenStarts = getHiddenStarts(slide);
    this.hiddenStarts.forEach((hiddenStart, object) => this.update(object, hiddenStart as Props));
  }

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

  /** Returns how one of the new slide's objects looks before the slide's first build. */
  private getStart(object: SlideObject): SlideObject {
    return { ...object, ...this.hiddenStarts.get(object) };
  }

  /** Merges two lists of objects and animates them. */
  private merge(from: readonly ObjectCopy[], to: readonly SlideObject[]): SlideObject[] {
    const [entering, leaving] = [new Set(to), new Set<SlideObject>(from)];
    const morphed = new Set<SlideObject>();
    for (const [object, partner] of this.matches.morphs) {
      if (entering.has(object) && leaving.has(partner) && this.morph(partner, object)) {
        morphed.add(object).add(partner);
      }
    }
    return this.getDrawingOrder(from, to).flatMap((object) => {
      const partner = this.matches.fromByTo.get(object);
      if (partner !== undefined) {
        return this.blend(partner, object);
      }
      if (morphed.has(object)) {
        return [object];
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
   * leaving stay just above what they were above, and ones that morph are with what they become.
   */
  private getDrawingOrder(from: readonly ObjectCopy[], to: readonly SlideObject[]): SlideObject[] {
    const morphing = new Map<SlideObject, SlideObject>();
    for (const object of to) {
      const partner = this.matches.morphs.get(object);
      if (partner !== undefined && from.includes(partner)) {
        morphing.set(partner, object);
      }
    }
    const leavingAbove = new Map<SlideObject | null, SlideObject[]>();
    let below: SlideObject | null = null;
    for (const object of from) {
      // Lists inside copies already refer to the new slide's objects, where they matched
      const partner = this.oldObjects.has(object)
        ? (this.matches.toByFrom.get(object) ?? morphing.get(object))
        : object;
      if (partner === undefined) {
        leavingAbove.set(below, [...(leavingAbove.get(below) ?? []), object]);
      } else {
        below = partner;
      }
    }
    return [
      ...(leavingAbove.get(null) ?? []),
      ...to.flatMap((object) => [
        ...from.filter((leaving) => morphing.get(leaving) === object),
        object,
        ...(leavingAbove.get(object) ?? []),
      ]),
    ];
  }

  private fadeOut(object: SlideObject): void {
    const rest = getObjectKind(object)?.restProps;
    if (rest !== undefined) {
      this.animate(object, rest);
    } else if (!this.oldBackgrounds.has(object) && object.opacity !== 0) {
      this.fade(object, 0, 0, FADE_FRACTION);
    }
  }

  private fadeIn(object: SlideObject): void {
    const { opacity } = this.getStart(object);
    const rest = getObjectKind(object)?.restProps;
    if (rest !== undefined) {
      this.update(object, rest);
      this.animate(object, pick(object, Object.keys(rest)));
    } else if (opacity !== 0) {
      this.update(object, { opacity: 0 });
      const start = object === this.newBackground ? 0 : 1 - FADE_FRACTION;
      this.fade(object, opacity, start, 1);
    }
  }

  /** Morphs one object into another, and returns whether both of them can be seen to do that. */
  private morph(from: ObjectCopy, to: SlideObject): boolean {
    const canMorph = [from, this.getStart(to)].every(
      (object) => resolveLiveProps(object).opacity !== 0 && !this.isBackground(object),
    );
    if (canMorph) {
      const { duration, easing } = this.transition;
      this.update(to, { opacity: 0 });
      this.changes.push(...Morph(from, to, { duration, easing }));
    }
    return canMorph;
  }

  /** Fades an object over part of the transition. */
  private fade(object: SlideObject, opacity: number, start: number, end: number): void {
    const { duration } = this.transition;
    const timing = {
      delay: duration * start,
      duration: duration * (end - start),
      easing: Easing.LINEAR,
    };
    this.changes.push(Animate(object, { opacity }, timing));
  }

  /** Animates an object from how the one it matched looked, and returns what to draw for it. */
  private blend(from: ObjectCopy, to: SlideObject): SlideObject[] {
    if (this.blended.has(to)) {
      return [to];
    }
    this.blended.add(to);
    this.placeByAnchor(from, to as ObjectCopy);
    const end = { ...this.getStart(to), ...this.fixGroupSizes(from, to) };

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
    return this.crossfade(from, to, end, changedKeys);
  }

  /** Moves both objects together, while one fades into the other. */
  private crossfade(
    from: ObjectCopy,
    to: SlideObject,
    end: SlideObject,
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
    this.animate(to, { ...pick(end, movingKeys), opacity: end.opacity });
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
    if (to.objectType === ObjectType.VIDEO && from.isPlaying === true && (to as Video).isPlaying) {
      // It keeps playing from wherever it is
      ignored.add("time");
    }
    const isMatched = (a: unknown, b: unknown) => this.matches.toByFrom.get(a as SlideObject) === b;
    // It matters which object it's attached to, even if they look alike, since they're in different
    // places
    const referenceKeys = new Set(["parent", ...getReferenceKeys(to)]);
    const isSame = (key: string) => {
      const [a, b] = [from[key], (to as ObjectCopy)[key]];
      return referenceKeys.has(key)
        ? (a ?? null) === (b ?? null) || (a != null && isMatched(a, b))
        : areValuesAlike(a, b, isMatched);
    };
    const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])].filter(
      (key) => key !== "objectType" && !UNSEEN_KEYS.has(key) && !ignored.has(key),
    );
    const changedKeys = keys.filter((key) => !isSame(key));
    // An object's position is measured from what it's attached to, so it's all different if that is
    const isAttachedElsewhere = ["parent", "from", "to"].some((key) => changedKeys.includes(key));
    return isAttachedElsewhere
      ? keys.filter((key) => changedKeys.includes(key) || typeof from[key] === "number")
      : changedKeys;
  }

  /** Whether an object can change by itself, rather than fading from one version to another. */
  private canAnimate(from: ObjectCopy, to: SlideObject, changedKeys: readonly string[]): boolean {
    const { contentKeys, isContainer = false } = getObjectKind(to) ?? {};
    return (
      isContainer ||
      changedKeys.every((key) => contentKeys?.includes(key) || canBlend(from, to, key))
    );
  }

  /**
   * Positions an object by the same point of its box as the one it becomes, without moving it, so
   * that the two are in the same place when one fades into the other.
   */
  private placeByAnchor(from: ObjectCopy, to: ObjectCopy): void {
    const { x, y } = resolveLiveProps(from);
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
   * Gives groups that fit their contents the boxes that they have on each slide, so that they don't
   * jump to fit what's leaving and entering too. Returns the new group's box, if so.
   */
  private fixGroupSizes(from: ObjectCopy, to: SlideObject): Props | null {
    const fitsContents = [from, to].some(
      (group) =>
        (group as Partial<Group>).width === null || (group as Partial<Group>).height === null,
    );
    if (to.objectType !== ObjectType.GROUP || !fitsContents) {
      return null;
    }
    const start = this.getFixedSize(from, this.getOldObject);
    const end = this.getFixedSize(to, () => undefined);
    if (start === null || end === null) {
      return null;
    }
    Object.assign(from, start);
    this.update(to, end);
    return end;
  }

  /** Returns the box that a group has, to keep it without fitting its contents. */
  private getFixedSize(
    object: SlideObject,
    getCurrentObject: ExpandOptions["getCurrentObject"],
  ): Props | null {
    try {
      const group = resolveLiveProps(object) as Group;
      const { origin, size } = getGroupLayout(group, { ...this.options, getCurrentObject }).box;
      return { boxX: origin.x, boxY: origin.y, ...size } satisfies Partial<HeldGroup>;
    } catch {
      // Drawing the group reports the error
      return null;
    }
  }

  /** Whether an object is certain to hide everything behind it, unlike a picture with clear parts. */
  isOpaqueBackground(object: SlideObject): boolean {
    const { src } = object as Partial<Image>;
    const isOpaque =
      object.objectType !== ObjectType.IMAGE || (typeof src === "string" && OPAQUE_IMAGE.test(src));
    return isOpaque && this.isBackground(object);
  }

  /** Whether an object covers the slide, and is likely to hide everything behind it. */
  isBackground(object: SlideObject): boolean {
    const { cornerRadius, fillColor, opacity, rotation } = this.getStart(object) as Rectangle;
    const isSolid =
      object.objectType === ObjectType.IMAGE ||
      (object.objectType === ObjectType.RECTANGLE && isOpaque(fillColor) && cornerRadius === 0);
    const bounds = isSolid && opacity === 1 && !rotation ? this.getBounds(object) : null;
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
  return [interpolateNumber, interpolateFill].some(({ check }) =>
    values.every((value) => check(value, key)),
  );
}

function pick(object: SlideObject, keys: readonly string[]): Props {
  return Object.fromEntries(keys.map((key) => [key, (object as ObjectCopy)[key]]));
}
