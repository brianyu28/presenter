import { getObjectDefinition, isComputedObject } from "../../computed/defineObject";
import { SlideObject } from "../../types/SlideObject";
import { isLine } from "../objects/line/connectedLines";

/**
 * Returns the children of a SlideObject, or of the properties an animation gives it, if they exist.
 * Custom objects can keep children in any property, either directly or within arrays, including
 * arrays of plain objects that hold them, like a table's rows. An animation's `owner` is its object.
 */
export function getObjectChildren(
  object: Partial<SlideObject>,
  owner: Partial<SlideObject> = object,
): SlideObject[] {
  const references = getReferenceKeys(owner);
  const properties = object as Record<string, unknown>;
  const children: SlideObject[] = [];
  // This runs for every object each time that a slide is drawn, so it skips most values right away
  for (const key of Object.keys(properties)) {
    const value = properties[key];
    if (
      typeof value === "object" &&
      value !== null &&
      key !== "parent" &&
      !references.includes(key)
    ) {
      children.push(...getSlideObjects(value));
    }
  }
  return children;
}

/** Returns the objects elsewhere on the slide that an object depends on, like a line's ends. */
export function getReferencedObjects(object: SlideObject): SlideObject[] {
  const properties = object as unknown as Record<string, unknown>;
  return getReferenceKeys(object).flatMap((key) => getSlideObjects(properties[key]));
}

/** Returns the properties that an object keeps the objects that it depends on in. */
export function getReferenceKeys(object: Partial<SlideObject>): readonly string[] {
  if (isComputedObject(object)) {
    return getObjectDefinition(object).references ?? [];
  }
  return isLine(object) ? ["from", "to"] : [];
}

function getSlideObjects(value: unknown): SlideObject[] {
  if (Array.isArray(value)) {
    return value.flatMap(getListedObjects);
  }
  return isSlideObject(value) ? [value] : [];
}

/** Returns the slide objects that an item of an array is or holds. */
function getListedObjects(item: unknown): SlideObject[] {
  if (typeof item !== "object" || item === null) {
    return [];
  }
  return Array.isArray(item) || isSlideObject(item)
    ? getSlideObjects(item)
    : Object.values(item).flatMap(getSlideObjects);
}

function isSlideObject(value: unknown): value is SlideObject {
  return typeof value === "object" && value !== null && "objectType" in value;
}
