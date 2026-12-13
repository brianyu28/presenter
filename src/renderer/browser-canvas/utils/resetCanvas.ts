import { Size } from "../../../types/Size";

/** Sets a canvas's size, which also clears it and resets its context (e.g. transforms, clips). */
export function resetCanvas(canvas: HTMLCanvasElement, size: Size): void {
  canvas.width = size.width;
  canvas.height = size.height;
}
