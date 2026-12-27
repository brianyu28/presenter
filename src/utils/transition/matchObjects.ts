import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import { isComputedObject, OBJECT_DEFINITION } from "../../computed/defineObject";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { ObjectType } from "../../types/ObjectType";
import { SlideObject } from "../../types/SlideObject";
import { getObjectKind } from "../objects/objectKinds";
import { getObjectChildren } from "../presentation/getObjectChildren";
import { ObjectCopy } from "./copyObjects";
import { areObjectsAlike, UNSEEN_KEYS } from "./isAlike";

/** Properties that hold the objects inside a group, mask or 3D object. */
const LIST_KEYS = ["objects", "meshes", "front", "nodes", "materials", "morphs"] as const;

/** The objects that two slides share. */
export interface ObjectMatches {
  /** The old slide's object for each of the new slide's */
  readonly fromByTo: Map<SlideObject, ObjectCopy>;
  /** The new slide's object for each of the old slide's */
  readonly toByFrom: Map<SlideObject, SlideObject>;
  /**
   * The old slide's object that each of the new slide's morphs from, since they have the same key
   * but aren't the same kind of object
   */
  readonly morphs: ReadonlyMap<SlideObject, ObjectCopy>;
  /** The new slide's objects that are only in computed objects, like a grid's items */
  readonly inComputed: ReadonlySet<SlideObject>;
}

/** Returns the lists of objects inside a pair of matched objects, by the property they're in. */
export function getContentLists(
  from: SlideObject,
  to: SlideObject,
): { readonly key: string; readonly from: ObjectCopy[]; readonly to: SlideObject[] }[] {
  // Computed objects draw what's in them their own way
  if (isComputedObject(to)) {
    return [];
  }
  return LIST_KEYS.flatMap((key) => {
    const fromList = (from as ObjectCopy)[key];
    const toList = (to as ObjectCopy)[key];
    return Array.isArray(fromList) && Array.isArray(toList)
      ? [{ key, from: fromList as ObjectCopy[], to: toList as SlideObject[] }]
      : [];
  });
}

/**
 * Matches the objects on two slides, and then the objects inside each pair that matched. Each object
 * is matched by its key, by being the same object, or by looking exactly the same, in that order.
 */
export function matchObjects(
  fromObjects: readonly ObjectCopy[],
  toObjects: readonly SlideObject[],
  originals: ReadonlyMap<SlideObject, SlideObject>,
): ObjectMatches {
  const fromByTo = new Map<SlideObject, ObjectCopy>();
  const toByFrom = new Map<SlideObject, SlideObject>();
  const morphs = new Map<SlideObject, ObjectCopy>();
  const computed: [from: ObjectCopy, to: SlideObject][] = [];
  const isMatched = (from: SlideObject, to: SlideObject) => toByFrom.get(from) === to;

  const matchLists = (fromList: readonly ObjectCopy[], toList: readonly SlideObject[]): void => {
    const pairs: [from: ObjectCopy, to: SlideObject][] = [];
    /** Matches objects that have the same ID, if they also pass a test. */
    const matchById = (
      getId: (object: SlideObject, isFrom: boolean) => unknown,
      test: (from: ObjectCopy, to: SlideObject) => boolean,
    ) => {
      const candidates = new Map<unknown, ObjectCopy[]>();
      for (const from of fromList) {
        const id = toByFrom.has(from) ? null : getId(from, true);
        if (id !== null) {
          const list = candidates.get(id);
          if (list === undefined) {
            candidates.set(id, [from]);
          } else {
            list.push(from);
          }
        }
      }
      for (const to of toList) {
        const list = fromByTo.has(to) ? undefined : candidates.get(getId(to, false));
        const index = list?.findIndex((from) => test(from, to)) ?? -1;
        const [from] = index === -1 ? [] : list!.splice(index, 1);
        if (from !== undefined) {
          fromByTo.set(to, from);
          toByFrom.set(from, to);
          pairs.push([from, to]);
        }
      }
    };
    matchById((object) => object.key ?? null, isSameKind);
    matchById(
      (object, isFrom) => (isFrom ? originals.get(object) : object),
      () => true,
    );
    matchById(getModelPartId, () => true);
    matchById(
      getSimpleLook,
      (from, to) => (from.key == null || to.key == null) && areObjectsAlike(from, to, isMatched),
    );

    for (const to of toList.filter(({ key }) => key != null)) {
      const from = fromByTo.has(to)
        ? undefined
        : fromList.find((object) => object.key === to.key && !toByFrom.has(object));
      if (from !== undefined && canMorph(from) && canMorph(to)) {
        morphs.set(to, from);
      }
    }

    for (const [from, to] of pairs) {
      for (const list of getContentLists(from, to)) {
        matchLists(list.from, list.to);
      }
      if (isComputedObject(to)) {
        computed.push([from, to]);
      }
    }
  };
  matchLists(fromObjects, toObjects);

  // What's in computed objects, like a grid's items, is matched once everything on the slides is,
  // since they can also refer to other objects on the slide
  const onFrom = getAllObjects(fromObjects);
  const onTo = getAllObjects(toObjects);
  const inComputed = new Set<SlideObject>();
  for (const [from, to] of computed) {
    const fromChildren = getObjectChildren(from).filter((child) => !onFrom.has(child));
    const toChildren = getObjectChildren(to).filter((child) => !onTo.has(child));
    matchLists([...new Set(fromChildren as ObjectCopy[])], [...new Set(toChildren)]);
    toChildren.forEach((child) => inComputed.add(child));
  }
  return { fromByTo, toByFrom, morphs, inComputed };
}

/** Whether one object can become another, rather than fading into it. */
function isSameKind(from: ObjectCopy, to: SlideObject): boolean {
  if (from.objectType !== to.objectType) {
    return false;
  }
  if (isComputedObject(from) || isComputedObject(to)) {
    return (
      isComputedObject(from) &&
      isComputedObject(to) &&
      from[OBJECT_DEFINITION] === to[OBJECT_DEFINITION]
    );
  }
  // A 3D model can't turn into another model
  return to.objectType !== ThreeObjectType.MODEL || from.src === (to as ObjectCopy).src;
}

/** Whether an object can morph into another kind. Ones that aren't drawn on the slide can't. */
function canMorph({ objectType }: SlideObject): boolean {
  return !UNMORPHED_TYPES.has(objectType);
}

/** 3D objects are drawn as part of a scene, and the others show something live or cover the slide. */
const UNMORPHED_TYPES: ReadonlySet<string> = new Set([
  ...Object.values(ThreeObjectType).filter((type) => type !== ThreeObjectType.SCENE),
  ObjectType.LIVE_INPUT,
  ObjectType.SLIDE_OBJECT,
  ObjectType.SPOTLIGHT,
  ObjectType.WEB_VIEW,
]);

/**
 * Returns an ID for the part of a 3D model that an object changes, or `null` for other objects. Parts
 * are found by name, so the same part is the same thing.
 */
function getModelPartId(object: SlideObject): string | null {
  if (getObjectKind(object)?.restProps === undefined) {
    return null;
  }
  const { name, path, presenterId } = object as ObjectCopy;
  return JSON.stringify([object.objectType, name ?? null, path ?? null, presenterId ?? null]);
}

/**
 * Returns an object's type, numbers, text and other simple properties as a string. Objects that
 * look alike have the same one, so only those need to be compared in full.
 */
function getSimpleLook(object: SlideObject): string {
  return Object.entries(resolveLiveProps(object))
    .filter(([key, value]) => !UNSEEN_KEYS.has(key) && ["number", "string"].includes(typeof value))
    .map(([key, value]) => `${key}:${value}`)
    .sort()
    .join("|");
}

/** Returns every object that's in a list, or inside a group, mask or 3D object in it. */
function getAllObjects(objects: readonly SlideObject[]): Set<SlideObject> {
  const found = new Set<SlideObject>();
  const add = (list: readonly SlideObject[]) => {
    for (const object of list) {
      if (!found.has(object)) {
        found.add(object);
        getContentLists(object, object).forEach(({ to }) => add(to));
      }
    }
  };
  add(objects);
  return found;
}
