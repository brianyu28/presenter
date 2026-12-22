import { ComputedObject } from "../../../computed/defineObject";
import { expandComputedObject } from "../../../computed/expandComputedObject";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawObjectsWithOpacity } from "../utils/drawObjectsWithOpacity";

/** Draws an object made with `defineObject`, by drawing what its definition's `draw` returns. */
export const renderComputed: BrowserCanvasObjectRenderer<ComputedObject<object>> = ({
  ctx,
  getCurrentObject,
  imageById,
  object,
  opacity,
  originalObject,
  renderObject,
  slideSize,
}) => {
  const targetOpacity = opacity * object.opacity;
  if (targetOpacity === 0) {
    return;
  }

  const objects = expandComputedObject(originalObject, object, {
    ctx,
    getCurrentObject,
    imageById,
    slideSize,
  });
  drawObjectsWithOpacity(objects, targetOpacity, ctx, renderObject);
};
