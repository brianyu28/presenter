import { ComputedObject } from "../../../computed/defineObject";
import { expandComputedObject } from "../../../computed/expandComputedObject";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";

/**
 * Adds an object made with `defineObject` to a PowerPoint slide as the objects that its definition
 * draws, so that they can be edited in PowerPoint like any others.
 */
export const renderComputed: PowerPointObjectRenderer<ComputedObject<object>> = ({
  ctx,
  getCurrentObject,
  imageById,
  object,
  opacity,
  originalObject,
  renderObject,
  slideSize,
  transform,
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
  for (const child of objects) {
    renderObject(child, transform, targetOpacity);
  }
};
