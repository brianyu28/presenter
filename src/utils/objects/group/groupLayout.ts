import type { ExpandOptions } from "../../../computed/expandComputedObject";
import { isAroundObjects } from "../../../computed/markedArea";
import { resolveLiveProps } from "../../../live/values/resolveLiveValues";
import { Group } from "../../../objects/Group";
import { Anchor } from "../../../types/Anchor";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { multiply, rotateAround, skewAround } from "../../layout/affine";
import { getAnchorPoint, getBoundingBox } from "../../layout/getBoundingBox";
import { getObjectBounds } from "../../layout/getObjectBounds";
import { getUnion } from "../../layout/getUnion";
import { ObjectPlace } from "../../layout/objectPlace";
import { isConnectedLine } from "../line/connectedLines";

/** Where a group is drawn. */
export interface GroupLayout {
  /** Where the origin of the group's own coordinates is, in the coordinates that the group is in. */
  readonly origin: Position;
  /** The box that the group is positioned by, in its own coordinates. */
  readonly box: BoundingBox;
  /** The points that it turns and is skewed around, in its own coordinates. */
  readonly rotateOrigin: Position;
  readonly skewOrigin: Position;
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
  const center = getAnchorPoint(box, Anchor.CENTER);
  return {
    origin: Position({ x: origin.x - box.origin.x * scaleX, y: origin.y - box.origin.y * scaleY }),
    box,
    rotateOrigin: Position({
      x: group.rotateOriginX ?? center.x,
      y: group.rotateOriginY ?? center.y,
    }),
    skewOrigin: Position({
      x: group.skewOriginX ?? center.x,
      y: group.skewOriginY ?? center.y,
    }),
  };
}

/** Returns the place of a group, which turns and is skewed around points in its own coordinates. */
export function getGroupPlace(group: Group, options: ExpandOptions): ObjectPlace {
  const { rotation, skewX, skewY } = options.ignoresRotation
    ? { rotation: 0, skewX: 0, skewY: 0 }
    : group;
  const layout = getGroupLayout(group, options);
  const { x, y } = layout.origin;
  return {
    transform: multiply(
      [group.scale * group.scaleX, 0, 0, group.scale * group.scaleY, x, y],
      rotateAround(layout.rotateOrigin, rotation),
      skewAround(layout.skewOrigin, skewX, skewY),
    ),
    getBox: () => getDrawnGroupBox(group, layout, options),
  };
}

/**
 * Returns a group's box, which is as wide or tall as its contents, wherever they are, without a size
 * or if it fits them.
 */
function getDrawnGroupBox(
  { height, objects, width }: Group,
  { box }: GroupLayout,
  options: ExpandOptions,
): BoundingBox {
  // The box that fits them was measured as if they weren't turned
  const fitsContents = (size: number | null) =>
    size === 0 || (size === null && !options.ignoresRotation);
  const contents =
    fitsContents(width) || fitsContents(height) ? getContentBounds(objects, options) : null;
  const across = fitsContents(width) && contents !== null ? contents : box;
  const down = fitsContents(height) && contents !== null ? contents : box;
  return BoundingBox({
    origin: Position({ x: across.origin.x, y: down.origin.y }),
    size: Size({ width: across.size.width, height: down.size.height }),
  });
}

/** Returns the box around objects as they are now, or `null` if none of their sizes are known. */
function getContentBounds(
  objects: readonly SlideObject[],
  options: ExpandOptions,
): BoundingBox | null {
  return getUnion(
    objects.map((child) => {
      // What a computed object draws isn't on the slide, so its live values haven't been read yet
      const current = resolveLiveProps(options.getCurrentObject(child) ?? child);
      // Lines and outlines follow other objects once those have been measured, so they don't count
      const isFollowing = isConnectedLine(child) || isAroundObjects(current);
      return isFollowing ? null : getObjectBounds(current, options, child);
    }),
  );
}
