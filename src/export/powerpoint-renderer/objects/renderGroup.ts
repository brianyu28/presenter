import { Group } from "../../../objects/Group";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";

export const renderGroup: PowerPointObjectRenderer<Group> = ({
  object: group,
  originalObject,
  opacity,
  renderAsImage,
  renderObject,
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

  const { origin } = getTransformedBoundingBox(
    Position({ x: group.x, y: group.y }),
    group.anchor,
    Size({ width: group.width * scale, height: group.height * scale }),
    transform,
  );
  const childTransform = {
    translateX: origin.x,
    translateY: origin.y,
    scale: scale * transform.scale,
  };

  for (const child of group.objects) {
    renderObject(child, childTransform, targetOpacity);
  }
};
