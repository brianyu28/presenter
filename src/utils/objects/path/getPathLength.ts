import { svgPathProperties } from "svg-path-properties";

/**
 * How far apart two points can be, in the path's units, and still be where a stroke carries on.
 * Where an arc ends is worked out, so it can be a little way from where the next part starts.
 */
const TOLERANCE = 1e-3;

/**
 * Returns the length of an SVG path description. For a path with several separate strokes, that's
 * the length of the longest one: each stroke of a partly drawn path starts being drawn at the same
 * time, so the path is fully drawn once its longest stroke is.
 */
export function getPathLength(path: string): number {
  let longest = 0;
  let length = 0;
  let end: { x: number; y: number } | null = null;
  for (const part of new svgPathProperties(path).getParts()) {
    const isSameStroke =
      end !== null &&
      Math.abs(part.start.x - end.x) < TOLERANCE &&
      Math.abs(part.start.y - end.y) < TOLERANCE;
    length = isSameStroke ? length + part.length : part.length;
    longest = Math.max(longest, length);
    end = part.end;
  }
  return longest;
}
