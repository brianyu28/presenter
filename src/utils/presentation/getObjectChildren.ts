import { SlideObject } from "../../types/SlideObject";

/**
 * Returns the children of a SlideObject, or of the properties an animation gives it, if they exist.
 * Custom objects can keep children in any property, either directly or within arrays.
 */
export function getObjectChildren(object: Partial<SlideObject>): SlideObject[] {
  return Object.entries(object).flatMap(([key, value]) =>
    REFERENCE_KEYS.has(key) ? [] : getSlideObjects(value),
  );
}

/** Properties that refer to other objects on the slide, rather than holding objects of their own */
const REFERENCE_KEYS = new Set(["parent"]);

function getSlideObjects(value: unknown): SlideObject[] {
  if (Array.isArray(value)) {
    return value.flatMap(getSlideObjects);
  }
  return isSlideObject(value) ? [value] : [];
}

function isSlideObject(value: unknown): value is SlideObject {
  return typeof value === "object" && value !== null && "objectType" in value;
}
