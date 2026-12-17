import type { ThreeScene } from "../../../3d/objects/ThreeScene";
import { renderThreeSceneFallback } from "../../../3d/renderers/renderThreeSceneFallback";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { CanvasContextType } from "../types/UnifiedCanvasContext";

/**
 * Draws a 3D scene with the renderer it carries. Outside of browsers, or until it's ready, it's
 * drawn with its fallback image, if it has one.
 */
export const renderThreeScene: BrowserCanvasObjectRenderer<ThreeScene> = (args) => {
  if (args.ctx.type === CanvasContextType.Browser) {
    const drawing = args.object.renderer.draw(args);
    if (drawing.status === "ready") {
      return;
    }
  }
  renderThreeSceneFallback(args);
};
