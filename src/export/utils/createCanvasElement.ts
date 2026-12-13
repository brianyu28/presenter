import type { Canvas } from "skia-canvas";

import { Size } from "../../types/Size";
import { getSkiaCanvas } from "./exportPackages";

export function createCanvasElement(size: Size): Canvas {
  const { Canvas } = getSkiaCanvas();
  return new Canvas(size.width, size.height);
}
