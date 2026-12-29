import type {
  Anchor,
  Arrow,
  Circle,
  Group,
  Image,
  Line,
  Path,
  Rectangle,
  SlideObject,
  SVG,
  Text,
  Video,
  WebView,
} from "presenter";

import { findAncestry } from "../session/objects";
import { hasTextBox } from "../text/textBox";
import type { Equation } from "presenter/equation";

type ResizableObject =
  | Arrow
  | Circle
  | Equation
  | Group
  | Image
  | Line
  | Path
  | Rectangle
  | SVG
  | Text
  | Video
  | WebView;

/** A place that an object can be dragged from to change its size: a side, a corner, or an end. */
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "start" | "end";

/** Returns a property's new value after a movement in the object's coordinates. */
export type GetValue = (x: number, y: number, isProportional: boolean) => number;

const POSITION_KEYS = ["x", "y", "startX", "startY", "endX", "endY"];
const SIZE_KEYS = ["width", "height", "maxWidth", "radius", "fontSize", "scale"] as const;
/** The smallest size that something can be dragged to, compared to its original size. */
const MINIMUM_SCALE = 0.02;

/** Whether an object is a line that goes through some points on its way. */
export function isThroughPoints(object: object): boolean {
  return (
    "startX" in object &&
    "points" in object &&
    Array.isArray(object.points) &&
    object.points.length > 0
  );
}

/**
 * Returns the properties that change when an object is moved, given how it looks now, other than for
 * the ends of a line that follow something else that's moving. An outline that's around another
 * object doesn't have any, and neither does a line that goes through points, which aren't numbers.
 */
export function getMovement(
  object: Record<string, unknown>,
  movingObjects: SlideObject[],
): Record<string, GetValue> {
  if (object["around"] != null || isThroughPoints(object)) {
    return {};
  }
  const isMoving = (target: unknown) =>
    target != null && findAncestry(movingObjects, target as SlideObject) !== null;
  const followingEnds = [
    ...(isMoving(object["from"]) ? ["startX", "startY"] : []),
    ...(isMoving(object["to"]) ? ["endX", "endY"] : []),
  ];
  return Object.fromEntries(
    POSITION_KEYS.filter((key) => !followingEnds.includes(key)).flatMap((key) => {
      const value = object[key];
      const getValue: GetValue = (x, y) =>
        (value as number) + (key.toLowerCase().endsWith("x") ? x : y);
      return typeof value === "number" ? [[key, getValue]] : [];
    }),
  );
}

/**
 * Returns the properties that change when an object is dragged by a handle, starting with its size.
 * The opposite side or corner of the object stays where it is, or its center if it's centered.
 */
export function getResize(
  slideObject: SlideObject,
  handle: Handle,
  /** The size that the object appears to be, in its own coordinates */
  size: { readonly width: number; readonly height: number },
  isCentered = false,
): Record<string, GetValue> {
  // What follows a variable or live data isn't a number to add to, so dragging leaves it alone
  const values = slideObject as unknown as Record<string, unknown>;
  const isLive = (key: string) => typeof values[key] === "object" && values[key] !== null;
  if (SIZE_KEYS.some(isLive)) {
    return {};
  }
  const getters = Object.fromEntries(
    Object.entries(getEdgeResize(slideObject, handle, size, isCentered)).filter(
      ([key]) => !isLive(key),
    ),
  );
  // Growing on both sides takes twice as much as the pointer moves
  return isCentered && handle !== "start" && handle !== "end"
    ? Object.fromEntries(
        Object.entries(getters).map(([key, getValue]): [string, GetValue] => [
          key,
          (x, y, isProportional) => getValue(x * 2, y * 2, isProportional),
        ]),
      )
    : getters;
}

function getEdgeResize(
  slideObject: SlideObject,
  handle: Handle,
  size: { readonly width: number; readonly height: number },
  isCentered: boolean,
): Record<string, GetValue> {
  const object = (
    ["Outline", "Spotlight"].includes(slideObject.objectType)
      ? { ...slideObject, objectType: "Rectangle" }
      : slideObject
  ) as ResizableObject;
  if (handle === "start" || handle === "end") {
    const { [`${handle}X` as const]: x, [`${handle}Y` as const]: y } = object as unknown as Record<
      string,
      number
    >;
    return {
      [`${handle}X`]: (moveX) => Math.round(x! + moveX),
      [`${handle}Y`]: (_, moveY) => Math.round(y! + moveY),
    };
  }

  const directionX = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const directionY = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  const isCorner = directionX !== 0 && directionY !== 0;

  /** Keeps the opposite side in place, given how much larger the object gets. */
  const getPosition = (
    values: { readonly anchor: Anchor; readonly x: number; readonly y: number },
    getGrowth: (...args: Parameters<GetValue>) => { width: number; height: number },
  ): Record<string, GetValue> => {
    const { x: anchorX, y: anchorY } = getAnchorFractions(values.anchor);
    return {
      x: (...args) => {
        const { width } = getGrowth(...args);
        const fixed = isCentered ? 0.5 : directionX === -1 ? 1 : 0;
        return Math.round(values.x + width * (anchorX - fixed));
      },
      y: (...args) => {
        const { height } = getGrowth(...args);
        const fixed = isCentered ? 0.5 : directionY === -1 ? 1 : 0;
        return Math.round(values.y + height * (anchorY - fixed));
      },
    };
  };

  /** How many times larger the object gets, following the corner as closely as it can. */
  const getScale = (x: number, y: number, { height, width }: typeof size) => {
    const growth = x * directionX * width + y * directionY * height;
    return Math.max(1 + growth / Math.max(width ** 2 + height ** 2, 1), MINIMUM_SCALE);
  };

  /** Resizes something by changing its font size, keeping its proportions. */
  const getFontSizeResize = (object: Equation | Text): Record<string, GetValue> => {
    const { fontSize } = object;
    const getFontSize: GetValue = (x, y) =>
      Math.max(1, Math.round(fontSize * getScale(x, y, size)));
    return {
      fontSize: getFontSize,
      ...getPosition(object, (...args) => {
        const growth = getFontSize(...args) / fontSize - 1;
        return { width: size.width * growth, height: size.height * growth };
      }),
    };
  };

  /**
   * Resizes text's box, rather than its letters. A side of a box that's as big as its text gets a
   * size of its own once it's dragged.
   */
  const getTextBoxResize = (text: Text): Record<string, GetValue> => {
    // Rounding up keeps text that fits on a line from wrapping as soon as it has a width
    const width = text.width ?? Math.ceil(size.width);
    const height = text.height ?? Math.ceil(size.height);
    const getSize = (...[x, y, isProportional]: Parameters<GetValue>) => {
      if (isCorner && isProportional) {
        const scale = getScale(x, y, { width, height });
        return { width: Math.round(width * scale), height: Math.round(height * scale) };
      }
      return {
        width: Math.max(1, Math.round(width + x * directionX)),
        height: Math.max(1, Math.round(height + y * directionY)),
      };
    };
    const position = getPosition(text, (...args) => {
      const newSize = getSize(...args);
      return { width: newSize.width - width, height: newSize.height - height };
    });
    // Only the sides that are dragged change, so a box can keep fitting its text the other way
    return {
      ...(directionX === 0 ? {} : { width: (...args) => getSize(...args).width }),
      ...(directionY === 0 ? {} : { height: (...args) => getSize(...args).height }),
      ...(directionX === 0 ? {} : { x: position["x"]! }),
      ...(directionY === 0 ? {} : { y: position["y"]! }),
    };
  };

  /**
   * Resizes an image that leaves out its width or height, which follows from its file. Only the one
   * that it gives changes, or its width if it gives neither.
   */
  const getAutomaticImageResize = (image: Image): Record<string, GetValue> => {
    const getSize = (x: number, y: number) => {
      const scale = getScale(x, y, size);
      return {
        width: Math.max(1, Math.round(size.width * scale)),
        height: Math.max(1, Math.round(size.height * scale)),
      };
    };
    return {
      ...(image.height === null
        ? { width: (x: number, y: number) => getSize(x, y).width }
        : { height: (x: number, y: number) => getSize(x, y).height }),
      ...getPosition(image, (x, y) => {
        const newSize = getSize(x, y);
        return { width: newSize.width - size.width, height: newSize.height - size.height };
      }),
    };
  };

  switch (object.objectType) {
    case "Rectangle":
    case "Image":
    case "Path":
    case "SVG":
    case "Video":
    case "WebView": {
      const { height, width } = object;
      if (width === null || height === null) {
        return getAutomaticImageResize(object as Image);
      }
      const isAlwaysProportional = !["Rectangle", "WebView"].includes(object.objectType);
      const getSize: (...args: Parameters<GetValue>) => typeof size = (x, y, isProportional) => {
        if (isCorner && isProportional !== isAlwaysProportional) {
          const scale = getScale(x, y, { height, width });
          return {
            width: Math.round(width * scale),
            height: Math.round(height * scale),
          };
        }
        return {
          width: Math.max(1, Math.round(width + x * directionX)),
          height: Math.max(1, Math.round(height + y * directionY)),
        };
      };
      return {
        width: (...args) => getSize(...args).width,
        height: (...args) => getSize(...args).height,
        ...getPosition(object, (...args) => {
          const newSize = getSize(...args);
          return { width: newSize.width - width, height: newSize.height - height };
        }),
      };
    }
    case "Circle": {
      const { radius } = object;
      const diameters = { width: radius * 2, height: radius * 2 };
      const getRadius: GetValue = (x, y) =>
        Math.max(1, Math.round(radius * getScale(x, y, diameters)));
      return {
        radius: getRadius,
        ...getPosition(object, (...args) => {
          const growth = (getRadius(...args) - radius) * 2;
          return { width: growth, height: growth };
        }),
      };
    }
    case "Text": {
      if (hasTextBox(object)) {
        return getTextBoxResize(object);
      }
      if (!isCorner) {
        const width = object.width!;
        const getWidth: GetValue = (x) => Math.max(1, Math.round(width + x * directionX));
        const { x } = getPosition(object, (...args) => ({
          width: getWidth(...args) - width,
          height: 0,
        }));
        return { width: getWidth, x: x! };
      }
      const resize = getFontSizeResize(object);
      const { fontSize } = object;
      const getFontSize = resize["fontSize"]!;
      // Text keeps wrapping in the same places
      const getScaled =
        (size: number): GetValue =>
        (...args) =>
          Math.round((size * getFontSize(...args)) / fontSize);
      return {
        ...resize,
        ...(object.width !== null && { width: getScaled(object.width) }),
        // Older versions of Presenter.js don't have a `maxWidth`
        ...(typeof object.maxWidth === "number" && { maxWidth: getScaled(object.maxWidth) }),
      };
    }
    // Equations are as big as their font, like text that doesn't wrap
    case "Equation":
      return getFontSizeResize(object);
    case "Group": {
      const { scale } = object;
      // A group that fits its contents is as big as it looks
      const width = object.width ?? size.width / Math.abs(scale * object.scaleX);
      const height = object.height ?? size.height / Math.abs(scale * object.scaleY);
      const getNewScale: GetValue = (x, y) =>
        Math.max(0.01, Math.round(scale * getScale(x, y, size) * 100) / 100);
      return {
        scale: getNewScale,
        ...getPosition(object, (...args) => {
          const growth = getNewScale(...args) - scale;
          return {
            width: width * object.scaleX * growth,
            height: height * object.scaleY * growth,
          };
        }),
      };
    }
    default:
      return {};
  }
}

/**
 * Returns how much further an object needs to grow for its side to follow the mouse, if its position
 * can't change. Something that stays centered grows on both sides, for example.
 */
export function getGrowthInPlace(
  { anchor }: { readonly anchor: Anchor },
  handle: Handle,
  axis: "x" | "y",
): number {
  const fraction = getAnchorFractions(anchor)[axis];
  const growing = handle.includes(axis === "x" ? "w" : "n") ? fraction : 1 - fraction;
  return growing === 0 ? 1 : 1 / growing;
}

/** Returns where an anchor is in an object, from 0 at the top left to 1 at the bottom right. */
export function getAnchorFractions(anchor: string): { readonly x: number; readonly y: number } {
  return {
    x: anchor.endsWith("left") ? 0 : anchor.endsWith("right") ? 1 : 0.5,
    y: anchor.startsWith("top") ? 0 : anchor.startsWith("bottom") ? 1 : 0.5,
  };
}
