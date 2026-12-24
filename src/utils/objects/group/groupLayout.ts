import type { ExpandOptions } from "../../../computed/expandComputedObject";
import { resolveLiveProps } from "../../../live/values/resolveLiveValues";
import { Group } from "../../../objects/Group";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { Affine, multiply, transformBox } from "../../layout/affine";
import { getBoundingBox } from "../../layout/getBoundingBox";
import { getObjectBounds } from "../../layout/getObjectBounds";
import { getUnion } from "../../layout/getUnion";
import { isConnectedLine } from "../line/connectedLines";

/** Where a group is drawn. */
export interface GroupLayout {
  /** Where the origin of the group's own coordinates is, in the coordinates that the group is in. */
  readonly origin: Position;
  /** The box that the group is positioned by, in its own coordinates. */
  readonly box: BoundingBox;
}

/** A group that keeps the box that its contents had, while they're changing. */
export interface HeldGroup extends Group {
  readonly boxX?: number;
  readonly boxY?: number;
}

/** Determines where a group goes, measuring its contents if its box fits them. */
export function getGroupLayout(group: Group, options: ExpandOptions): GroupLayout {
  const { anchor, boxX = 0, boxY = 0, height, width, x, y } = group as HeldGroup;
  // Rotating something in a group doesn't move the group
  const contents =
    width === null || height === null
      ? getContentBounds(group.objects, { ...options, ignoresRotation: true })
      : null;
  const box = BoundingBox({
    origin: Position({
      x: width === null ? (contents?.origin.x ?? 0) : boxX,
      y: height === null ? (contents?.origin.y ?? 0) : boxY,
    }),
    size: Size({
      width: width ?? contents?.size.width ?? 0,
      height: height ?? contents?.size.height ?? 0,
    }),
  });

  // Keep negative scales negative so that a flipped group stays in place around its anchor
  const scaleX = group.scale * group.scaleX;
  const scaleY = group.scale * group.scaleY;
  const { origin } = getBoundingBox(
    Position({ x, y }),
    anchor,
    Size({ width: box.size.width * scaleX, height: box.size.height * scaleY }),
  );
  return {
    origin: Position({ x: origin.x - box.origin.x * scaleX, y: origin.y - box.origin.y * scaleY }),
    box,
  };
}

/**
 * Returns how to go from a group's own coordinates to the coordinates that the group is in, with the
 * same steps as `renderGroup`.
 */
export function getGroupTransform(
  group: Group,
  options: ExpandOptions,
  { origin }: GroupLayout = getGroupLayout(group, options),
): Affine {
  const { rotation, rotateOriginX, rotateOriginY, skewOriginX, skewOriginY, skewX, skewY } = group;
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians(rotation)), Math.sin(radians(rotation))];
  return multiply(
    [group.scale * group.scaleX, 0, 0, group.scale * group.scaleY, origin.x, origin.y],
    [1, 0, 0, 1, rotateOriginX, rotateOriginY],
    [cos, sin, -sin, cos, 0, 0],
    [1, 0, 0, 1, -rotateOriginX, -rotateOriginY],
    [1, 0, 0, 1, skewOriginX, skewOriginY],
    [1, Math.tan(radians(skewY)), Math.tan(radians(skewX)), 1, 0, 0],
    [1, 0, 0, 1, -skewOriginX, -skewOriginY],
  );
}

/** Returns the box that a group is drawn in, in the coordinates that the group is in. */
export function getGroupBounds(group: Group, options: ExpandOptions): BoundingBox {
  const layout = getGroupLayout(group, options);
  const { size } = layout.box;
  // A group without a width or a height is as wide or tall as its contents, wherever they are
  const contents =
    size.width === 0 || size.height === 0 ? getContentBounds(group.objects, options) : null;
  const [across, down] = [
    size.width === 0 && contents !== null ? contents : layout.box,
    size.height === 0 && contents !== null ? contents : layout.box,
  ];
  return transformBox(
    getGroupTransform(
      options.ignoresRotation ? { ...group, rotation: 0, skewX: 0, skewY: 0 } : group,
      options,
      layout,
    ),
    BoundingBox({
      origin: Position({ x: across.origin.x, y: down.origin.y }),
      size: Size({ width: across.size.width, height: down.size.height }),
    }),
  );
}

/** Returns the box around objects as they are now, or `null` if none of their sizes are known. */
function getContentBounds(
  objects: readonly SlideObject[],
  options: ExpandOptions,
): BoundingBox | null {
  return getUnion(
    // Lines are connected to objects once those have been measured, so they don't count
    objects
      .filter((child) => !isConnectedLine(child))
      .map((child) =>
        // What a computed object draws isn't on the slide, so its live values haven't been read yet
        getObjectBounds(resolveLiveProps(options.getCurrentObject(child) ?? child), options, child),
      ),
  );
}
