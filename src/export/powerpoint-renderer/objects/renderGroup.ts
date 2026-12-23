import { Group } from "../../../objects/Group";
import { getGroupLayout } from "../../../utils/objects/group/groupLayout";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getTransformedPosition } from "../utils/getTransformedPosition";

export const renderGroup: PowerPointObjectRenderer<Group> = ({
  ctx,
  getCurrentObject,
  imageById,
  object: group,
  originalObject,
  opacity,
  renderAsImage,
  renderObject,
  slideSize,
  transform,
}) => {
  const targetOpacity = opacity * group.opacity;
  if (targetOpacity === 0) {
    return;
  }

  // Objects in PowerPoint can only be moved and resized as a group
  const { rotation, scaleX, scaleY, skewX, skewY } = group;
  const scale = group.scale * scaleX;
  // A group shrunk to nothing isn't shown, though text with a size of 0 would get PowerPoint's own
  if (scale === 0 || group.scale * scaleY === 0) {
    return;
  }
  if (rotation !== 0 || skewX !== 0 || skewY !== 0 || scaleX !== scaleY || scale < 0) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const layout = getGroupLayout(group, { ctx, getCurrentObject, imageById, slideSize });
  const origin = getTransformedPosition(layout.origin, transform);
  const childTransform = {
    translateX: origin.x,
    translateY: origin.y,
    scale: scale * transform.scale,
  };

  for (const child of group.objects) {
    renderObject(child, childTransform, targetOpacity);
  }
};
