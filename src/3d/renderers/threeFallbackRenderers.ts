import { PowerPointObjectRenderer } from "../../export/powerpoint-renderer/types/PowerPointObjectRenderer";
import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { SlideObject } from "../../types/SlideObject";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import { renderThreeSceneFallback } from "./renderThreeSceneFallback";
import { renderThreeScenePowerPointFallback } from "./renderThreeScenePowerPointFallback";

/**
 * Draws 3D scenes with their fallback images.
 *
 * @deprecated Leave this out: scenes are drawn with their fallback images wherever they can't be drawn
 * in 3D.
 */
export const THREE_FALLBACK_OBJECT_RENDERERS: Record<
  string,
  BrowserCanvasObjectRenderer<SlideObject>
> = {
  [ThreeObjectType.SCENE]: renderThreeSceneFallback as BrowserCanvasObjectRenderer<SlideObject>,
};

/** Adds 3D scenes' fallback images to PowerPoint files as pictures of their own. */
export const THREE_POWERPOINT_FALLBACK_OBJECT_RENDERERS: Record<
  string,
  PowerPointObjectRenderer<SlideObject>
> = {
  [ThreeObjectType.SCENE]:
    renderThreeScenePowerPointFallback as PowerPointObjectRenderer<SlideObject>,
};
