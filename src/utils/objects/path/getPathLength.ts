import { svgPathProperties } from "svg-path-properties";

/** Returns the total length of an SVG path description. */
export function getPathLength(path: string): number {
  return new svgPathProperties(path).getTotalLength();
}
