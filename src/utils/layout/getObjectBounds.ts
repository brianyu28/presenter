import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import type { ThreeScene } from "../../3d/objects/ThreeScene";
import { isComputedObject } from "../../computed/defineObject";
import { expandComputedObject, ExpandOptions } from "../../computed/expandComputedObject";
import type { Equation } from "../../equation/Equation";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { Arrow } from "../../objects/Arrow";
import { Circle } from "../../objects/Circle";
import { Group } from "../../objects/Group";
import { Image } from "../../objects/Image";
import { Line } from "../../objects/Line";
import { Path } from "../../objects/Path";
import { Polygon } from "../../objects/Polygon";
import { Rectangle } from "../../objects/Rectangle";
import { SVG } from "../../objects/SVG";
import { Text } from "../../objects/Text";
import { getPreviousLayout } from "../../renderer/browser-canvas/objects/renderEquation";
import { getTextBox } from "../../renderer/browser-canvas/utils/text/getTextBox";
import { Anchor } from "../../types/Anchor";
import { BoundingBox } from "../../types/BoundingBox";
import { ObjectType } from "../../types/ObjectType";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getEquationSize } from "../objects/equation/equationGeometry";
import { getEquationTransition } from "../objects/equation/equationTransition";
import { getImageSize } from "../objects/image/imageSize";
import { getBoundingBox } from "./getBoundingBox";
import { getLineBoundingBox } from "./getLineBoundingBox";

/**
 * Returns the box that an object is drawn in, in the coordinates of whatever it's in, without
 * counting stroke widths. Returns `null` for objects whose size isn't known.
 */
export function getObjectBounds(
  object: SlideObject,
  options: ExpandOptions,
  originalObject: SlideObject = object,
): BoundingBox | null {
  if (isComputedObject(object)) {
    return getUnion(
      expandComputedObject(originalObject, object, options).map((child) =>
        getObjectBounds(options.getCurrentObject(child) ?? child, options),
      ),
    );
  }

  switch (object.objectType) {
    case ObjectType.RECTANGLE:
    case ObjectType.SVG:
    case ObjectType.PATH:
    case ObjectType.SPOTLIGHT:
    case ObjectType.MASK:
    case ObjectType.WEB_VIEW:
    case ThreeObjectType.SCENE: {
      const { x, y, anchor, width, height } = object as Rectangle | SVG | Path | ThreeScene;
      return getBoundingBox(Position({ x, y }), anchor, Size({ width, height }));
    }
    case ObjectType.IMAGE: {
      const image = object as Image;
      const size = getImageSize(image, options.imageById);
      return size && getBoundingBox(Position({ x: image.x, y: image.y }), image.anchor, size);
    }
    case ObjectType.GROUP: {
      const group = object as Group;
      const { width, height } = group;
      const scaleX = group.scale * group.scaleX;
      const scaleY = group.scale * group.scaleY;
      if (width === null || height === null) {
        const { origin, box } = getGroupLayout(group, options);
        return getPlacedBox(box, origin, scaleX, scaleY);
      }
      // A group without a size is wherever its contents are
      const contents =
        width === 0 && height === 0 ? getContentBounds(group.objects, options) : null;
      if (contents !== null) {
        return getPlacedBox(contents, Position({ x: group.x, y: group.y }), scaleX, scaleY);
      }
      return getBoundingBox(
        Position({ x: group.x, y: group.y }),
        group.anchor,
        Size({ width: width * Math.abs(scaleX), height: height * Math.abs(scaleY) }),
      );
    }
    case ObjectType.CIRCLE: {
      const { x, y, anchor, radius } = object as Circle;
      return getBoundingBox(
        Position({ x, y }),
        anchor,
        Size({ width: radius * 2, height: radius * 2 }),
      );
    }
    case ObjectType.TEXT:
      return getTextBox(object as Text, options.ctx).bounds;
    case ObjectType.LINE:
    case ObjectType.ARROW: {
      const { startX, startY, endX, endY } = object as Line | Arrow;
      return getLineBoundingBox(startX, startY, endX, endY);
    }
    case ObjectType.POLYGON: {
      const { points } = object as Polygon;
      return getUnion(
        points.map((point) => BoundingBox({ origin: point, size: Size({ width: 0, height: 0 }) })),
      );
    }
    case ObjectType.EQUATION: {
      const equation = object as Equation;
      const typesetting = equation.typesetter.typeset(equation.latex, equation.display);
      if (typesetting.status !== "ready") {
        return null;
      }
      const size = getEquationSize(equation, typesetting.layout);
      const previousLayout = getPreviousLayout(equation);
      const previousSize = previousLayout && getEquationSize(equation, previousLayout);
      const progress = getEquationTransition(equation)?.progress ?? 1;
      const blend = (from: number, to: number) => from + (to - from) * progress;
      return getBoundingBox(
        Position({ x: equation.x, y: equation.y }),
        equation.anchor ?? Anchor.TOP_LEFT,
        previousSize === null
          ? size
          : Size({
              width: blend(previousSize.width, size.width),
              height: blend(previousSize.height, size.height),
            }),
      );
    }
    default:
      return null;
  }
}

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

/** Returns the smallest box around some boxes, or `null` if there are none. */
function getUnion(boxes: readonly (BoundingBox | null)[]): BoundingBox | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    if (box === null) {
      continue;
    }
    left = Math.min(left, box.origin.x);
    top = Math.min(top, box.origin.y);
    right = Math.max(right, box.origin.x + box.size.width);
    bottom = Math.max(bottom, box.origin.y + box.size.height);
  }
  if (left === Infinity) {
    return null;
  }
  return BoundingBox({
    origin: Position({ x: left, y: top }),
    size: Size({ width: right - left, height: bottom - top }),
  });
}
