import { LiveProps } from "../live/values/LiveValue";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";

export interface Image extends SlideObject {
  readonly objectType: typeof ObjectType.IMAGE;
  readonly anchor: Anchor;
  readonly height: number;
  readonly imageId: string | null;
  readonly imagePath: string | null;
  readonly cornerRadius: number;
  readonly smooth: boolean;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export function Image(props: LiveProps<Image> | null = null): Image {
  return SlideObject({
    objectType: ObjectType.IMAGE,
    anchor: DEFAULT_ANCHOR,
    cornerRadius: 0,
    height: 100,
    imageId: null,
    imagePath: null,
    smooth: true,
    width: 100,
    x: 0,
    y: 0,
    ...(props as Partial<Image> | null),
  });
}
