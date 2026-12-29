import { UnifiedCanvasContext } from "../../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Size } from "../../../types/Size";
import { createCanvasElement } from "../../utils/createCanvasElement";
import { getUnifiedContext } from "../../utils/getUnifiedContext";

/** Images by what they were drawn from, and then by their size */
const drawnImages = new WeakMap<object, Map<string, string>>();

/** Draws an image of something, unless it's already been drawn at that size, like for another slide. */
export function drawImageOnce(
  source: object,
  size: Size,
  draw: (ctx: UnifiedCanvasContext) => void,
): string {
  const images = drawnImages.get(source) ?? new Map<string, string>();
  drawnImages.set(source, images);
  const key = `${size.width}x${size.height}`;
  let image = images.get(key);
  if (image === undefined) {
    const canvas = createCanvasElement(size);
    draw(getUnifiedContext(canvas.getContext("2d")));
    image = canvas.toDataURL("png");
    images.set(key, image);
  }
  return image;
}
