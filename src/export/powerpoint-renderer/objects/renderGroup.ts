import { Group } from "../../../objects/Group";
import { getObjectBounds } from "../../../utils/layout/getObjectBounds";
import { isOverlapping } from "../../../utils/layout/isOverlapping";
import { getGroupLayout } from "../../../utils/objects/group/groupLayout";
import {
  PowerPointObjectRenderer,
  PowerPointObjectRendererArgs,
} from "../types/PowerPointObjectRenderer";
import { getTransformedPosition } from "../utils/getTransformedPosition";

export const renderGroup: PowerPointObjectRenderer<Group> = (args) => {
  const { object: group, originalObject, opacity, renderAsImage, renderObject, transform } = args;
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
  const isTransformed =
    rotation !== 0 || skewX !== 0 || skewY !== 0 || scaleX !== scaleY || scale < 0;
  // Fading each object would show the ones behind it, where they overlap
  if (isTransformed || (group.opacity < 1 && hasOverlap(group, args))) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }

  const layout = getGroupLayout(group, args);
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

/** Whether any of the objects in a group are on top of each other. */
function hasOverlap({ objects }: Group, args: PowerPointObjectRendererArgs<Group>): boolean {
  const boxes = objects.map((child) =>
    getObjectBounds(args.getCurrentObject(child) ?? child, args, child),
  );
  return boxes.some((box, i) =>
    boxes.slice(0, i).some((other) => box !== null && other !== null && isOverlapping(box, other)),
  );
}
