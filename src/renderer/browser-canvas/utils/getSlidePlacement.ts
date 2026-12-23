import { LayerPlacement, UnifiedCanvasContext } from "../types/UnifiedCanvasContext";

/** Returns what a context ends up drawn onto, since objects that fade together have their own layer. */
export function getSlidePlacement(ctx: UnifiedCanvasContext): LayerPlacement {
  let placement: LayerPlacement = { ctx, opacity: 1 };
  while (placement.ctx.layerOf !== undefined) {
    const { ctx: next, opacity } = placement.ctx.layerOf;
    placement = { ctx: next, opacity: placement.opacity * opacity };
  }
  return placement;
}
