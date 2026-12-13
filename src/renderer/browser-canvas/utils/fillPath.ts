import { Color } from "../../../types/Color";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../types/UnifiedPath2D";

interface Args {
  readonly ctx: UnifiedCanvasContext;
  readonly path: UnifiedPath2D;
  readonly color: Color;
  readonly opacity?: number | null;
}

export function fillPath({ ctx, path, color, opacity = null }: Args) {
  ctx.context.fillStyle = getRgbStringForColor(color, opacity);
  ctx.context.fill(path.path);
}
