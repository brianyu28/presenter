import { SlideObject } from "../../../types/SlideObject";
import { getDrawnBox } from "../../../utils/layout/getDrawnBox";
import { BrowserCanvasObjectRendererArgs } from "../types/BrowserCanvasObjectRenderer";
import { drawWithOpacity } from "./drawWithOpacity";

/** Draws the objects inside a container, such as a group, with the container's opacity. */
export function drawObjectsWithOpacity(
  objects: readonly SlideObject[],
  opacity: number,
  args: BrowserCanvasObjectRendererArgs<SlideObject>,
): void {
  const { ctx, renderObject } = args;
  // A single object has nothing to overlap with, so it doesn't need a separate layer
  if (objects.length <= 1) {
    objects.forEach((object) => renderObject(object, opacity));
    return;
  }

  const getBox = () => getDrawnBox(objects, args);
  drawWithOpacity(ctx, opacity, getBox, (layerCtx, layerOpacity) => {
    for (const object of objects) {
      renderObject(object, layerOpacity, layerCtx);
    }
  });
}
