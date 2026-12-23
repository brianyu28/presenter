import { Group } from "../../../objects/Group";
import { getHexStringForColor } from "../../../utils/color/getHexStringForColor";
import { getGroupLayout } from "../../../utils/objects/group/groupLayout";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawObjectsWithOpacity } from "../utils/drawObjectsWithOpacity";
import { startWebViews } from "../utils/webViews/startWebViews";

export const renderGroup: BrowserCanvasObjectRenderer<Group> = ({
  ctx,
  getCurrentObject,
  imageById,
  object: group,
  opacity,
  renderObject,
  slideSize,
  webViews,
}) => {
  const scaleX = group.scale * group.scaleX;
  const scaleY = group.scale * group.scaleY;
  const { rotation, rotateOriginX, rotateOriginY, skewOriginX, skewOriginY, skewX, skewY } = group;

  // Prevent rendering if scale is zero
  if (scaleX === 0 || scaleY === 0) {
    if (webViews !== undefined) {
      startWebViews(group.objects, getCurrentObject, renderObject);
    }
    return;
  }

  const { origin, box } = getGroupLayout(group, { ctx, getCurrentObject, imageById, slideSize });
  ctx.context.save();

  // Apply translation and scale transformations
  ctx.context.translate(origin.x, origin.y);
  ctx.context.scale(scaleX, scaleY);

  // Apply rotation transformation
  ctx.context.translate(rotateOriginX, rotateOriginY);
  ctx.context.rotate((rotation * Math.PI) / 180);
  ctx.context.translate(-rotateOriginX, -rotateOriginY);

  // Apply skew transformation
  ctx.context.translate(skewOriginX, skewOriginY);
  ctx.context.transform(
    1,
    Math.tan((skewY * Math.PI) / 180),
    Math.tan((skewX * Math.PI) / 180),
    1,
    0,
    0,
  );
  ctx.context.translate(-skewOriginX, -skewOriginY);

  drawObjectsWithOpacity(group.objects, opacity * group.opacity, ctx, renderObject);

  // If there's a preview color, render it to help with debugging group size/position
  if (group.previewColor !== null) {
    ctx.context.fillStyle = getHexStringForColor(group.previewColor);
    ctx.context.fillRect(box.origin.x, box.origin.y, box.size.width, box.size.height);
  }

  // Show indicator for rotation origin, to help with developing and debugging rotation
  if (group.rotateOriginPreviewSize > 0) {
    ctx.context.fillStyle = "red";
    ctx.context.beginPath();
    ctx.context.arc(rotateOriginX, rotateOriginY, group.rotateOriginPreviewSize, 0, 2 * Math.PI);
    ctx.context.fill();
  }

  // Show indicator for skew origin, to help with developing and debugging skew
  if (group.skewOriginPreviewSize > 0) {
    ctx.context.fillStyle = "blue";
    ctx.context.beginPath();
    ctx.context.arc(skewOriginX, skewOriginY, group.skewOriginPreviewSize, 0, 2 * Math.PI);
    ctx.context.fill();
  }

  ctx.context.restore();
};
