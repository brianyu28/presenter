import { SlideObject } from "../../types/SlideObject";

/** A copy of an object, which can be changed while a transition is being made. */
export type ObjectCopy = SlideObject & Record<string, unknown>;

/** The object on a slide that each copy is of. */
const originalByCopy = new WeakMap<SlideObject, SlideObject>();

/** Returns the object that a transition copied, or an object itself if it isn't a copy. */
export function getOriginalObject(object: SlideObject): SlideObject {
  return originalByCopy.get(object) ?? object;
}

export function isSlideObject(value: unknown): value is SlideObject {
  return typeof value === "object" && value !== null && "objectType" in value;
}

/**
 * Replaces the slide objects in a property's value: the value itself, or ones in arrays, including
 * in arrays of plain objects, like a table's rows. Returns the value as it is if nothing changed.
 */
export function replaceObjects(
  value: unknown,
  replace: (object: SlideObject) => SlideObject,
): unknown {
  if (Array.isArray(value)) {
    return mapChanged(value, (item) => replaceInItem(item, replace));
  }
  return isSlideObject(value) ? replace(value) : value;
}

function replaceInItem(item: unknown, replace: (object: SlideObject) => SlideObject): unknown {
  if (typeof item !== "object" || item === null || Array.isArray(item) || isSlideObject(item)) {
    return replaceObjects(item, replace);
  }
  const entries = Object.entries(item);
  const values = entries.map(([, value]) => replaceObjects(value, replace));
  return values.some((value, index) => value !== entries[index]?.[1])
    ? { ...item, ...Object.fromEntries(entries.map(([key], index) => [key, values[index]])) }
    : item;
}

function mapChanged(items: unknown[], map: (item: unknown) => unknown): unknown[] {
  const mapped = items.map(map);
  return mapped.some((item, index) => item !== items[index]) ? mapped : items;
}

/**
 * Copies objects as they are in a slide's state, along with the objects in them and that they refer
 * to. Returns the copies, and the original that each copy is of.
 */
export function copyObjects(
  objects: readonly SlideObject[],
  objectState: ReadonlyMap<SlideObject, SlideObject>,
): { readonly copies: ObjectCopy[]; readonly originals: ReadonlyMap<SlideObject, SlideObject> } {
  const copyByOriginal = new Map<SlideObject, ObjectCopy>();
  const originals = new Map<SlideObject, SlideObject>();

  const copy = (original: SlideObject): ObjectCopy => {
    const previous = copyByOriginal.get(original);
    if (previous !== undefined) {
      return previous;
    }
    const copied = { ...(objectState.get(original) ?? original) } as ObjectCopy;
    copyByOriginal.set(original, copied);
    originals.set(copied, original);
    originalByCopy.set(copied, original);
    replaceObjectsInCopy(copied, copy);
    return copied;
  };

  return { copies: objects.map(copy), originals };
}

/** Replaces the objects in each of a copy's properties. */
export function replaceObjectsInCopy(
  copy: ObjectCopy,
  replace: (object: SlideObject) => SlideObject,
): void {
  for (const [key, value] of Object.entries(copy)) {
    const replaced = replaceObjects(value, replace);
    if (replaced !== value) {
      copy[key] = replaced;
    }
  }
}
