import { Group } from "../../../objects/Group";
import { getObjectBounds } from "../../../utils/layout/getObjectBounds";
import { isOverlapping } from "../../../utils/layout/isOverlapping";
import {
  PowerPointObjectRenderer,
  PowerPointObjectRendererArgs,
} from "../types/PowerPointObjectRenderer";

export const renderGroup: PowerPointObjectRenderer<Group> = (args) => {
  const { object: group, originalObject, opacity, renderAsImage, renderObject, transform } = args;
  const targetOpacity = opacity * group.opacity;
  if (targetOpacity === 0) {
    return;
  }

  // Fading each object would show the ones behind it, where they overlap
  if (group.opacity < 1 && hasOverlap(group, args)) {
    renderAsImage(originalObject, transform, opacity);
    return;
  }
  for (const child of group.objects) {
    renderObject(child, transform, targetOpacity);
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
