import { ObjectType } from "../../../../types/ObjectType";
import { SlideObject } from "../../../../types/SlideObject";
import { getObjectChildren } from "../../../../utils/presentation/getObjectChildren";
import { BrowserCanvasObjectRendererArgs } from "../../types/BrowserCanvasObjectRenderer";

/**
 * Lets the web views in something that has no size yet, like a group that grows from nothing, start
 * loading before they appear.
 */
export function startWebViews({
  getCurrentObject,
  object,
  renderObject,
  webViews,
}: BrowserCanvasObjectRendererArgs<SlideObject>): void {
  const startIn = (parent: SlideObject) => {
    for (const child of getObjectChildren(parent)) {
      if (child.objectType === ObjectType.WEB_VIEW) {
        renderObject(child, 0);
      } else {
        startIn(getCurrentObject(child) ?? child);
      }
    }
  };
  if (webViews !== undefined) {
    startIn(object);
  }
}
