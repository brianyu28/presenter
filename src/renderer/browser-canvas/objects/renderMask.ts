import { Mask } from "../../../objects/Mask";
import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getHexStringForColor } from "../../../utils/color/getHexStringForColor";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawObjectsWithOpacity } from "../utils/drawObjectsWithOpacity";

export const renderMask: BrowserCanvasObjectRenderer<Mask> = ({
  ctx,
  object: mask,
  opacity,
  renderObject,
}) => {
  ctx.context.save();

  const bbox = getBoundingBox(
    Position({ x: mask.x, y: mask.y }),
    mask.anchor,
    Size({ width: mask.width, height: mask.height }),
  );

  ctx.context.beginPath();
  ctx.context.rect(bbox.origin.x, bbox.origin.y, bbox.size.width, bbox.size.height);

  if (mask.preview) {
    ctx.context.lineWidth = 4;
    ctx.context.strokeStyle = getHexStringForColor(Color.RED);
    ctx.context.stroke();
  }

  ctx.context.clip();

  drawObjectsWithOpacity(mask.objects, opacity * mask.opacity, ctx, renderObject);

  ctx.context.restore();
};
