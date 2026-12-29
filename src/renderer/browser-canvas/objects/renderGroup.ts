import { Group } from "../../../objects/Group";
import { getHexStringForColor } from "../../../utils/color/getHexStringForColor";
import { getGroupLayout } from "../../../utils/objects/group/groupLayout";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawObjectsWithOpacity } from "../utils/drawObjectsWithOpacity";

export const renderGroup: BrowserCanvasObjectRenderer<Group> = (args) => {
  const { ctx, object: group, opacity } = args;
  drawObjectsWithOpacity(group.objects, opacity * group.opacity, args);

  // If there's a preview color, render it to help with debugging group size/position
  if (group.previewColor !== null) {
    const { box } = getGroupLayout(group, args);
    ctx.context.fillStyle = getHexStringForColor(group.previewColor);
    ctx.context.fillRect(box.origin.x, box.origin.y, box.size.width, box.size.height);
  }

  // Show indicator for rotation origin, to help with developing and debugging rotation
  if (group.rotateOriginPreviewSize > 0) {
    ctx.context.fillStyle = "red";
    ctx.context.beginPath();
    const { x, y } = getGroupLayout(group, args).rotateOrigin;
    ctx.context.arc(x, y, group.rotateOriginPreviewSize, 0, 2 * Math.PI);
    ctx.context.fill();
  }

  // Show indicator for skew origin, to help with developing and debugging skew
  if (group.skewOriginPreviewSize > 0) {
    ctx.context.fillStyle = "blue";
    ctx.context.beginPath();
    const { x, y } = getGroupLayout(group, args).skewOrigin;
    ctx.context.arc(x, y, group.skewOriginPreviewSize, 0, 2 * Math.PI);
    ctx.context.fill();
  }
};
