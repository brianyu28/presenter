import { PowerPointObjectRenderer } from "../../export/powerpoint-renderer/types/PowerPointObjectRenderer";
import { SlideObject } from "../../types/SlideObject";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import { renderThreeScenePowerPointFallback } from "./renderThreeScenePowerPointFallback";

/** Adds 3D scenes' fallback images to PowerPoint files as pictures of their own. */
export const THREE_POWERPOINT_FALLBACK_OBJECT_RENDERERS: Record<
  string,
  PowerPointObjectRenderer<SlideObject>
> = {
  [ThreeObjectType.SCENE]:
    renderThreeScenePowerPointFallback as PowerPointObjectRenderer<SlideObject>,
};
