import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { transformBox } from "../../../utils/layout/affine";
import { CanvasContextType, UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { getSlidePlacement } from "./getSlidePlacement";
import { resetCanvas } from "./resetCanvas";

/** Least of the slide that a layer counts as covering, since even a small one takes time. */
const MIN_LAYER_AREA = 1 / 16;

/** Canvases from finished layers in the browser, kept since a layer can be needed every frame */
const unusedCanvases: HTMLCanvasElement[] = [];

/**
 * Draws overlapping shapes with a shared opacity, so that shapes behind others don't show through.
 *
 * Partly transparent shapes are drawn at full opacity to a separate layer, which is then drawn with
 * the shared opacity. `draw` should use the context and opacity that it's given.
 *
 * `getBox` returns a box that everything is drawn inside of, if that's known. The layer is only as
 * big as that, since smaller ones are much faster.
 */
export function drawWithOpacity(
  ctx: UnifiedCanvasContext,
  opacity: number,
  getBox: (() => BoundingBox | null) | null,
  draw: (ctx: UnifiedCanvasContext, opacity: number) => void,
): void {
  if (opacity <= 0 || opacity >= 1) {
    draw(ctx, opacity);
    return;
  }

  const { origin, size } = getLayerBox(ctx, getBox);
  const layerBudget = ctx.type === CanvasContextType.Browser ? ctx.layerBudget : undefined;
  if (layerBudget !== undefined) {
    const { height, width } = getSlidePlacement(ctx).ctx.context.canvas;
    const area = Math.max(MIN_LAYER_AREA, (size.width * size.height) / (width * height));
    if (area > layerBudget.remaining) {
      draw(ctx, opacity);
      return;
    }
    layerBudget.remaining -= area;
  }

  const layerCanvas = createLayerCanvas(ctx, size);
  const layerContext = layerCanvas.getContext("2d");
  if (layerContext === null) {
    draw(ctx, opacity);
    return;
  }

  try {
    const { a, b, c, d, e, f } = ctx.context.getTransform();
    layerContext.setTransform(a, b, c, d, e - origin.x, f - origin.y);
    const layerOf = { ctx, opacity, origin };
    draw({ ...ctx, context: layerContext, layerOf } as UnifiedCanvasContext, 1);

    ctx.context.save();
    ctx.context.resetTransform();
    ctx.context.globalAlpha *= opacity;
    if (ctx.type === CanvasContextType.Browser) {
      ctx.context.drawImage(layerCanvas, origin.x, origin.y);
    } else {
      ctx.context.drawCanvas(layerCanvas, origin.x, origin.y);
    }
    ctx.context.restore();
  } finally {
    if (ctx.type === CanvasContextType.Browser) {
      unusedCanvases.push(layerCanvas);
    }
  }
}

/** Returns the part of the canvas that a layer needs to cover, in whole pixels. */
function getLayerBox(
  { context }: UnifiedCanvasContext,
  getBox: (() => BoundingBox | null) | null,
): BoundingBox {
  const { width, height } = context.canvas;
  let box: BoundingBox | null = null;
  try {
    box = getBox?.() ?? null;
  } catch {
    // Drawing the object reports what went wrong
  }
  if (box === null) {
    return BoundingBox({ size: Size({ width, height }) });
  }

  const { a, b, c, d, e, f } = context.getTransform();
  const { origin, size } = transformBox([a, b, c, d, e, f], box);
  // A pixel more on each side, for smooth edges
  const x = Math.max(0, Math.floor(origin.x) - 1);
  const y = Math.max(0, Math.floor(origin.y) - 1);
  const right = Math.min(width, Math.ceil(origin.x + size.width) + 1);
  const bottom = Math.min(height, Math.ceil(origin.y + size.height) + 1);
  // A number that's missing somewhere in the object leaves no box to fit
  if (![x, y, right, bottom].every(Number.isFinite)) {
    return BoundingBox({ size: Size({ width, height }) });
  }
  return BoundingBox({
    origin: Position({ x, y }),
    // A canvas without a size can't be drawn, so one that's off the slide still has a pixel
    size: Size({ width: Math.max(1, right - x), height: Math.max(1, bottom - y) }),
  });
}

/** Returns an empty canvas for a layer on the context's canvas. */
function createLayerCanvas({ context, type }: UnifiedCanvasContext, size: Size): HTMLCanvasElement {
  if (type === CanvasContextType.Browser) {
    const canvas = unusedCanvases.pop() ?? document.createElement("canvas");
    resetCanvas(canvas, size);
    return canvas;
  }

  // Use the canvas's own class, since only exports can import `skia-canvas`
  const Canvas = context.canvas.constructor as new (
    width: number,
    height: number,
  ) => HTMLCanvasElement;
  return new Canvas(size.width, size.height);
}
