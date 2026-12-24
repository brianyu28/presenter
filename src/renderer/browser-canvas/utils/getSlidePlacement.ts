import { Position } from "../../../types/Position";
import { LayerPlacement, UnifiedCanvasContext } from "../types/UnifiedCanvasContext";

/** Returns what a context ends up drawn onto, since objects that fade together have their own layer. */
export function getSlidePlacement(ctx: UnifiedCanvasContext): LayerPlacement {
  let placement: LayerPlacement = { ctx, opacity: 1, origin: Position({ x: 0, y: 0 }) };
  while (placement.ctx.layerOf !== undefined) {
    const { ctx: next, opacity, origin } = placement.ctx.layerOf;
    placement = {
      ctx: next,
      opacity: placement.opacity * opacity,
      origin: Position({ x: placement.origin.x + origin.x, y: placement.origin.y + origin.y }),
    };
  }
  return placement;
}
