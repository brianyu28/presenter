import { ObjectType } from "../../../../types/ObjectType";
import { SlideObject } from "../../../../types/SlideObject";
import { getObjectChildren } from "../../../../utils/presentation/getObjectChildren";
import { BrowserCanvasObjectRendererArgs } from "../../types/BrowserCanvasObjectRenderer";

type RendererArgs = BrowserCanvasObjectRendererArgs<SlideObject>;

/**
 * Lets the web views in something that has no size yet, like a group that grows from nothing, start
 * loading before they appear.
 */
export function startWebViews(
  objects: readonly SlideObject[],
  getCurrentObject: RendererArgs["getCurrentObject"],
  renderObject: RendererArgs["renderObject"],
): void {
  for (const object of objects) {
    if (object.objectType === ObjectType.WEB_VIEW) {
      renderObject(object, 0);
    } else {
      const children = getObjectChildren(getCurrentObject(object) ?? object);
      startWebViews(children, getCurrentObject, renderObject);
    }
  }
}
