import type { Canvas } from "skia-canvas";

import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";

/**
 * Returns the part of a slide that contains everything drawn on a canvas, or null if the canvas is
 * empty.
 */
export function getContentBounds(canvas: Canvas, resolution: number): BoundingBox | null {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);

  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha !== 0) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
    }
  }

  if (right === -1) {
    return null;
  }

  // Include one more pixel on each side, in case an edge was too faint to see at this resolution
  return BoundingBox({
    origin: Position({ x: (left - 1) / resolution, y: (top - 1) / resolution }),
    size: Size({
      width: (right - left + 3) / resolution,
      height: (bottom - top + 3) / resolution,
    }),
  });
}
