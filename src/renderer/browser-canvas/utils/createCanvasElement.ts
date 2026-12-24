import { Size } from "../../../types/Size";

export function createCanvasElement(size: Size): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("width", size.width.toString());
  canvas.setAttribute("height", size.height.toString());
  canvas.setAttribute("aria-hidden", "true");

  canvas.style.position = "absolute";
  canvas.style.width = "100%";
  // Its number of pixels is rounded, so isn't quite the slide's shape
  canvas.style.aspectRatio = `${size.width} / ${size.height}`;

  return canvas;
}
