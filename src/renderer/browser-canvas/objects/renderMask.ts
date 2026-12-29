import { Mask } from "../../../objects/Mask";
import { Color } from "../../../types/Color";
import { getHexStringForColor } from "../../../utils/color/getHexStringForColor";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawObjectsWithOpacity } from "../utils/drawObjectsWithOpacity";

export const renderMask: BrowserCanvasObjectRenderer<Mask> = (args) => {
  const { ctx, object: mask, opacity, place } = args;
  const { origin, size } = place.getBox()!;
  ctx.context.save();

  ctx.context.beginPath();
  ctx.context.rect(origin.x, origin.y, size.width, size.height);

  if (mask.preview) {
    ctx.context.lineWidth = 4;
    ctx.context.strokeStyle = getHexStringForColor(Color.RED);
    ctx.context.stroke();
  }

  ctx.context.clip();

  drawObjectsWithOpacity(mask.objects, opacity * mask.opacity, args);

  ctx.context.restore();
};
