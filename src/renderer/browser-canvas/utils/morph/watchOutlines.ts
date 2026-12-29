import { ThreeObjectType } from "../../../../3d/objects/ThreeObjectType";
import { isComputedObject } from "../../../../computed/defineObject";
import { ObjectType } from "../../../../types/ObjectType";
import { SlideObject } from "../../../../types/SlideObject";
import { BrowserCanvasObjectRenderer } from "../../types/BrowserCanvasObjectRenderer";
import { OutlineContext } from "./OutlineContext";
import { UnsupportedDrawingError } from "./UnsupportedDrawingError";

type Renderers = Record<string, BrowserCanvasObjectRenderer<any>>;

/** Objects that never have outlines, some of which take a while to draw or show something live. */
const UNSUPPORTED_TYPES: ReadonlySet<string> = new Set([
  ObjectType.DIMMING,
  ObjectType.VIDEO,
  ObjectType.WEB_VIEW,
  ThreeObjectType.SCENE,
]);

/**
 * Returns renderers that draw every object as if it's opaque, and tell the context how opaque it is
 * instead. Some draw differently when they're partly transparent, to hide where shapes overlap.
 */
export function watchOutlines(renderers: Renderers, context: OutlineContext): Renderers {
  const watch =
    (render: BrowserCanvasObjectRenderer<any>): BrowserCanvasObjectRenderer<SlideObject> =>
    (args) => {
      const { object, opacity } = args;
      if (UNSUPPORTED_TYPES.has(object.objectType)) {
        throw new UnsupportedDrawingError(`a ${object.objectType}`);
      }
      const total = opacity * object.opacity;
      if (total === 0) {
        return;
      }
      context.withOpacity(total, () =>
        render({
          ...args,
          // What a computed object draws is kept for as long as it's the same
          object: isComputedObject(object) ? object : { ...object, opacity: 1 },
          opacity: isComputedObject(object) ? 1 / object.opacity : 1,
        }),
      );
    };
  return Object.fromEntries(Object.entries(renderers).map(([key, render]) => [key, watch(render)]));
}
