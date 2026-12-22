import {
  CanvasContextType,
  UnifiedCanvasContext,
} from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { SlideObject } from "../types/SlideObject";
import { ComputedObject } from "./defineObject";
import { expandComputedObject, ExpandOptions } from "./expandComputedObject";

/**
 * Returns the objects that a computed object draws, before there's a canvas to draw it on, to find
 * the fonts, images and packages they need. Text is measured roughly,
 * and images without their files, so call `invalidateDrawings`
 * once finished, for the objects to be laid out properly when they're drawn.
 */
export function findDrawnObjects(
  originalObject: SlideObject,
  object: ComputedObject<object>,
  options: Omit<ExpandOptions, "ctx" | "imageById">,
): SlideObject[] {
  try {
    return expandComputedObject(originalObject, object, {
      ...options,
      ctx: ESTIMATING_CONTEXT,
      imageById: {},
    });
  } catch {
    // Drawing the slide reports what went wrong
    return [];
  }
}

const ESTIMATING_CONTEXT = {
  type: CanvasContextType.Browser,
  context: {
    font: "",
    measureText(text: string) {
      const fontSize = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 16);
      return {
        width: text.length * fontSize * 0.5,
        actualBoundingBoxAscent: fontSize * 0.8,
        actualBoundingBoxDescent: fontSize * 0.2,
        fontBoundingBoxAscent: fontSize * 0.8,
        fontBoundingBoxDescent: fontSize * 0.2,
      };
    },
  },
} as unknown as UnifiedCanvasContext;
