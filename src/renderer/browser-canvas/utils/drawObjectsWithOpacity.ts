import { SlideObject } from "../../../types/SlideObject";
import { BrowserCanvasObjectRendererArgs } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { drawWithOpacity } from "./drawWithOpacity";

/** Draws the objects inside a container, such as a group, with the container's opacity. */
export function drawObjectsWithOpacity(
  objects: readonly SlideObject[],
  opacity: number,
  ctx: UnifiedCanvasContext,
  renderObject: BrowserCanvasObjectRendererArgs<SlideObject>["renderObject"],
): void {
  // A single object has nothing to overlap with, so it doesn't need a separate layer
  const [onlyObject] = objects;
  if (objects.length === 1 && onlyObject !== undefined) {
    renderObject(onlyObject, opacity);
    return;
  }

  drawWithOpacity(ctx, opacity, (layerCtx, layerOpacity) => {
    for (const object of objects) {
      renderObject(object, layerOpacity, layerCtx);
    }
  });
}
