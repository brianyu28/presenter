import { LiveProps } from "../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { defined } from "../utils/core/defined";

export interface Image extends SlideObject {
  readonly objectType: typeof ObjectType.IMAGE;
  readonly anchor: Anchor;
  /** `null` follows from the width and the file's proportions, or is the file's own height. */
  readonly height: number | null;
  readonly cornerRadius: number;
  readonly smooth: boolean;
  /** The path or URL of the image, a raw SVG, or an ID from the presentation's `resources`. */
  readonly src: string | null;
  /** `null` follows from the height and the file's proportions, or is the file's own width. */
  readonly width: number | null;
  readonly x: number;
  readonly y: number;
}

export function Image(props: LiveProps<Image> | null = null): Image {
  return SlideObject({
    objectType: ObjectType.IMAGE,
    anchor: DEFAULT_ANCHOR,
    cornerRadius: 0,
    height: null,
    smooth: true,
    src: null,
    width: null,
    x: 0,
    y: 0,
    ...defined(props as Partial<Image> | null),
  });
}
