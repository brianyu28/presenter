import type { ExpandOptions } from "../../../computed/expandComputedObject";
import { resolveLiveProps } from "../../../live/values/resolveLiveValues";
import { Group } from "../../../objects/Group";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { Affine, multiply } from "../../layout/affine";
import { getBoundingBox } from "../../layout/getBoundingBox";
import { getObjectBounds } from "../../layout/getObjectBounds";
import { getUnion } from "../../layout/getUnion";

/** Where a group is drawn. */
export interface GroupLayout {
  /** Where the origin of the group's own coordinates is, in the coordinates that the group is in. */
  readonly origin: Position;
  /** The box that the group is positioned by, in its own coordinates. */
  readonly box: BoundingBox;
}

/** Determines where a group goes, measuring its contents if its box fits them. */
export function getGroupLayout(group: Group, options: ExpandOptions): GroupLayout {
  const { anchor, height, width, x, y } = group;
  const contents =
    width === null || height === null ? getContentBounds(group.objects, options) : null;
  const box = BoundingBox({
    origin: Position({
      x: width === null ? (contents?.origin.x ?? 0) : 0,
      y: height === null ? (contents?.origin.y ?? 0) : 0,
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
export function getGroupTransform(group: Group, options: ExpandOptions): Affine {
  const { origin } = getGroupLayout(group, options);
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
  const { anchor, height, objects, width, x, y } = group;
  const scaleX = group.scale * group.scaleX;
  const scaleY = group.scale * group.scaleY;
  if (width === null || height === null) {
    const { origin, box } = getGroupLayout(group, options);
    return getPlacedBox(box, origin, scaleX, scaleY);
  }
  // A group without a size is wherever its contents are
  const contents = width === 0 && height === 0 ? getContentBounds(objects, options) : null;
  if (contents !== null) {
    return getPlacedBox(contents, Position({ x, y }), scaleX, scaleY);
  }
  return getBoundingBox(
    Position({ x, y }),
    anchor,
    Size({ width: width * Math.abs(scaleX), height: height * Math.abs(scaleY) }),
  );
}

/** Returns the box around objects as they are now, or `null` if none of their sizes are known. */
function getContentBounds(
  objects: readonly SlideObject[],
  options: ExpandOptions,
): BoundingBox | null {
  return getUnion(
    objects.map((child) =>
      // What a computed object draws isn't on the slide, so its live values haven't been read yet
      getObjectBounds(resolveLiveProps(options.getCurrentObject(child) ?? child), options, child),
    ),
  );
}

/** Returns where a box in a group's own coordinates is drawn, given where their origin is. */
function getPlacedBox(
  { origin: start, size }: BoundingBox,
  origin: Position,
  scaleX: number,
  scaleY: number,
): BoundingBox {
  // Negative scales flip the box to the other side of the origin
  return BoundingBox({
    origin: Position({
      x: origin.x + Math.min(start.x * scaleX, (start.x + size.width) * scaleX),
      y: origin.y + Math.min(start.y * scaleY, (start.y + size.height) * scaleY),
    }),
    size: Size({ width: size.width * Math.abs(scaleX), height: size.height * Math.abs(scaleY) }),
  });
}
