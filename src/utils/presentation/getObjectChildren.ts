import { getObjectDefinition, isComputedObject } from "../../computed/defineObject";
import { SlideObject } from "../../types/SlideObject";
import { isLine } from "../objects/line/connectedLines";

/**
 * Returns the children of a SlideObject, or of the properties an animation gives it, if they exist.
 * Custom objects can keep children in any property, either directly or within arrays, including
 * arrays of plain objects that hold them, like a table's rows.
 */
export function getObjectChildren(object: Partial<SlideObject>): SlideObject[] {
  const references = getReferenceKeys(object);
  return Object.entries(object).flatMap(([key, value]) =>
    key === "parent" || references.includes(key) ? [] : getSlideObjects(value),
  );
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
