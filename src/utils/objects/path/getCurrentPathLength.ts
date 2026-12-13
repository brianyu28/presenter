import { Path } from "../../../objects/Path";
import { SlideObject } from "../../../types/SlideObject";
import { getPathLength } from "./getPathLength";

/**
 * Most recently measured length for each original path object. Holding a single entry per object
 * keeps long morphs, where every frame has a different path, from accumulating memory.
 */
const measuredLengthByObject = new WeakMap<SlideObject, { path: string; length: number }>();

/**
 * Returns the length of a path in its current animated state.
 *
 * `pathLength` is measured when a Path is created, so it's out of date once an animation changes
 * the path. Measuring is relatively expensive, so only do it when the length affects rendering.
 */
export function getCurrentPathLength(path: Path, originalObject: SlideObject): number {
  const originalPath = originalObject as Path;

  // The length only affects strokes that are partially drawn
  const isPartiallyDrawn = path.drawn !== 0 && path.drawn !== 1;
  const isPathUnchanged = path.path === originalPath.path;
  // Respect lengths that the presentation animates for itself
  const isLengthOverridden = path.pathLength !== originalPath.pathLength;
  if (!isPartiallyDrawn || isPathUnchanged || isLengthOverridden) {
    return path.pathLength;
  }

  const measured = measuredLengthByObject.get(originalObject);
  if (measured !== undefined && measured.path === path.path) {
    return measured.length;
  }

  const length = getPathLength(path.path);
  measuredLengthByObject.set(originalObject, { path: path.path, length });
  return length;
}
