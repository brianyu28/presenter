import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";

/**
 * Returns no renderers, since Presenter.js draws 3D scenes itself, loading three the first time a
 * scene needs it.
 *
 * @deprecated Leave this out: 3D scenes no longer need renderers of their own.
 */
export async function getThreeObjectRenderers(
  _presentation?: Presentation,
): Promise<Record<string, BrowserCanvasObjectRenderer<SlideObject>>> {
  return {};
}
