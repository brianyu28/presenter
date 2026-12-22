import { Color } from "../../../types/Color";
import { getHexStringForColor } from "../../../utils/color/getHexStringForColor";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { UnifiedPath2D } from "../types/UnifiedPath2D";
import { getStrokeDashes } from "./getStrokeDashes";

interface Args {
  readonly color: Color;
  readonly ctx: UnifiedCanvasContext;
  readonly dashGap?: number | null;
  readonly dashLength?: number;
  /** Whether the part that's drawn always ends in a dash, for something at its end to join onto. */
  readonly isEndDashed?: boolean;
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
  dashGap = null,
  dashLength = 0,
  isEndDashed = false,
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

  const dashes = getStrokeDashes({
    capLength: isRounded ? width : 0,
    dashGap,
    dashLength,
    drawn: pathLength === null ? 1 : (drawn ?? 1),
    isDrawnFromCenter,
    isEndDashed,
    pathLength: pathLength ?? 0,
  });
  if (dashes === null) {
    return;
  }
  ctx.context.setLineDash(dashes.pattern);
  ctx.context.lineDashOffset = dashes.offset;

  ctx.context.lineWidth = width;
  ctx.context.strokeStyle = getHexStringForColor(color, opacity);
  ctx.context.lineCap = isRounded ? "round" : "butt";
  ctx.context.lineJoin = isRoundedLineJoin ? "round" : "miter";

  ctx.context.stroke(path.path);
}
