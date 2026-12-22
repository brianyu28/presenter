import { Size } from "../../../types/Size";
import { CanvasContextType, UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { resetCanvas } from "./resetCanvas";

/** Canvases from finished layers in the browser, kept since a layer can be needed every frame */
const unusedCanvases: HTMLCanvasElement[] = [];

/**
 * Draws overlapping shapes with a shared opacity, so that shapes behind others don't show through.
 *
 * Partly transparent shapes are drawn at full opacity to a separate layer, which is then drawn with
 * the shared opacity. `draw` should use the context and opacity that it's given.
 */
export function drawWithOpacity(
  ctx: UnifiedCanvasContext,
  opacity: number,
  draw: (ctx: UnifiedCanvasContext, opacity: number) => void,
): void {
  const layerBudget = ctx.type === CanvasContextType.Browser ? ctx.layerBudget : undefined;
  if (opacity <= 0 || opacity >= 1 || layerBudget?.remaining === 0) {
    draw(ctx, opacity);
    return;
  }
  if (layerBudget !== undefined) {
    layerBudget.remaining--;
  }

  const layerCanvas = createLayerCanvas(ctx);
  const layerContext = layerCanvas.getContext("2d");
  if (layerContext === null) {
    draw(ctx, opacity);
    return;
  }

  try {
    layerContext.setTransform(ctx.context.getTransform());
    draw({ ...ctx, context: layerContext, layerOf: { ctx, opacity } } as UnifiedCanvasContext, 1);

    ctx.context.save();
    ctx.context.resetTransform();
    ctx.context.globalAlpha *= opacity;
    if (ctx.type === CanvasContextType.Browser) {
      ctx.context.drawImage(layerCanvas, 0, 0);
    } else {
      ctx.context.drawCanvas(layerCanvas, 0, 0);
    }
    ctx.context.restore();
  } finally {
    if (ctx.type === CanvasContextType.Browser) {
      unusedCanvases.push(layerCanvas);
    }
  }
}

/** Returns an empty canvas with the same size as the context's canvas. */
function createLayerCanvas({ context, type }: UnifiedCanvasContext): HTMLCanvasElement {
  const { width, height } = context.canvas;
  if (type === CanvasContextType.Browser) {
    const canvas = unusedCanvases.pop() ?? document.createElement("canvas");
    resetCanvas(canvas, Size({ width, height }));
    return canvas;
  }

  // Use the canvas's own class, since only exports can import `skia-canvas`
  const Canvas = context.canvas.constructor as new (
    width: number,
    height: number,
  ) => HTMLCanvasElement;
  return new Canvas(width, height);
}
