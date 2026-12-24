import { ComputedObject } from "../../../computed/defineObject";
import { expandComputedObject } from "../../../computed/expandComputedObject";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxPhraseBounds } from "./renderText";

/**
 * Adds an object made with `defineObject` to a PowerPoint slide as the objects that its definition
 * draws, so that they can be edited in PowerPoint like any others.
 */
export const renderComputed: PowerPointObjectRenderer<ComputedObject<object>> = (args) => {
  const { object, opacity, originalObject, renderObject, transform } = args;
  const targetOpacity = opacity * object.opacity;
  if (targetOpacity === 0) {
    return;
  }

  const objects = expandComputedObject(originalObject, object, {
    ...args,
    movePhraseBounds: (bounds, text) => getPptxPhraseBounds(bounds, text, args.ctx),
  });
  for (const child of objects) {
    renderObject(child, transform, targetOpacity);
  }
};
