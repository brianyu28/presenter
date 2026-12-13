import { Color } from "../../../types/Color";
import { getHexStringForColor } from "../../../utils/color/getHexStringForColor";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../types/UnifiedPath2D";

interface Args {
  readonly color: Color;
  readonly ctx: UnifiedCanvasContext;
  readonly drawn?: number | null;
  readonly isDrawnFromCenter?: boolean;
  readonly isRounded?: boolean;
  readonly isRoundedLineJoin?: boolean;
  readonly opacity?: number | null;
  readonly path: UnifiedPath2D;
  readonly pathLength?: number | null;
  readonly width: number;
}

export function drawStroke({
  ctx,
  color,
  drawn = null,
  isDrawnFromCenter = false,
  isRounded = false,
  isRoundedLineJoin = false,
  opacity = null,
  path,
  pathLength = null,
  width,
}: Args) {
  if (width === 0 || drawn === 0) {
    return;
  }

  if (drawn !== null && pathLength !== null && drawn !== 1) {
    const fullPathLength = pathLength + (isRounded ? width : 0);
    const drawnLength = pathLength * drawn;
    // Use a gap as long as the path so that the dash never repeats, even if the length is imprecise
    ctx.context.setLineDash([drawnLength, fullPathLength]);
    ctx.context.lineDashOffset = isDrawnFromCenter ? -(fullPathLength - drawnLength) / 2 : 0;
  } else {
    ctx.context.setLineDash([]);
    ctx.context.lineDashOffset = 0;
  }

  ctx.context.lineWidth = width;
  ctx.context.strokeStyle = getHexStringForColor(color, opacity);
  ctx.context.lineCap = isRounded ? "round" : "butt";
  ctx.context.lineJoin = isRoundedLineJoin ? "round" : "miter";

  ctx.context.stroke(path.path);
}
