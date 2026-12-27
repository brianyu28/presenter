import { Size } from "../../../types/Size";
import { CanvasContextType, UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { resetCanvas } from "./resetCanvas";

/** Returns a new canvas of the same kind as a context's, for drawing that isn't on the slide yet. */
export function createScratchCanvas(
  { context, type }: UnifiedCanvasContext,
  size: Size,
): HTMLCanvasElement {
  if (type === CanvasContextType.Browser) {
    const canvas = document.createElement("canvas");
    resetCanvas(canvas, size);
    return canvas;
  }

  // Use the canvas's own class, since only exports can import `skia-canvas`
  const Canvas = context.canvas.constructor as new (
    width: number,
    height: number,
  ) => HTMLCanvasElement;
  return new Canvas(size.width, size.height);
}
