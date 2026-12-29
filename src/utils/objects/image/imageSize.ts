import type { Image } from "../../../objects/Image";
import type { Video } from "../../../objects/Video";
import type { UnifiedImage } from "../../../renderer/browser-canvas/types/UnifiedImage";
import { Animate } from "../../../types/Animate";
import { ObjectType } from "../../../types/ObjectType";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { getPictureSize } from "../../image/getPictureSize";
import { interpolate } from "../../interpolate/interpolate";
import { getVideoCover } from "../video/videoStills";

/** Where an image's state keeps what it's resizing from, partway through an animation. */
const RESIZE = Symbol("presenter.imageResize");

interface ImageResize {
  readonly from: ImageState;
  readonly progress: number;
}

/** An object whose size can come from a file. */
type SizedObject = Image | Video;
type ImageState<T = SizedObject> = T & { readonly [RESIZE]?: ImageResize };

/**
 * Returns the size that an image or a video is drawn at, taking whichever of its width and height it
 * leaves out from its file. Returns `null` if that depends on a file that hasn't loaded.
 */
export function getImageSize(
  image: SizedObject,
  imageById: Readonly<Record<string, UnifiedImage>>,
): Size | null {
  const id =
    image.objectType === ObjectType.VIDEO ? getVideoCover(image) : image.imageId || image.imagePath;
  const file = imageById[id ?? ""]?.image;
  return getSize(image, file === undefined ? null : getPictureSize(file));
}

function getSize(image: SizedObject, file: Size | null): Size | null {
  const resize = (image as ImageState)[RESIZE];
  const to = getSettledSize(image, file);
  if (resize === undefined) {
    return to;
  }
  const from = getSize(resize.from, file);
  if (from === null || to === null) {
    return null;
  }
  // Easings can overshoot, but sizes can't be negative
  const blend = (a: number, b: number) => Math.max(0, a + (b - a) * resize.progress);
  return Size({ width: blend(from.width, to.width), height: blend(from.height, to.height) });
}

/** Returns an image's size without counting any resize that's under way. */
function getSettledSize({ height, width }: SizedObject, file: Size | null): Size | null {
  if (width !== null && height !== null) {
    return Size({ width, height });
  }
  if (file === null || file.width === 0 || file.height === 0) {
    return null;
  }
  if (width !== null) {
    return Size({ width, height: (width * file.height) / file.width });
  }
  if (height !== null) {
    return Size({ width: (height * file.width) / file.height, height });
  }
  return file;
}

/**
 * Returns the state of an image or a video partway through an animation. When the animation changes which of
 * its width and height are given, the sizes to blend depend on its file, so the state keeps what
 * it's resizing from for `getImageSize` to blend.
 */
export function animateImage<T extends SizedObject>(
  object: T,
  props: Partial<T>,
  proportion: number,
  interpolators: Animate<SlideObject>["interpolators"],
): T {
  const { width = object.width, height = object.height, ...blendedProps } = props;
  const isResizing = "width" in props || "height" in props;
  if (!isResizing || proportion === 0) {
    return interpolate(object, props, proportion, interpolators);
  }
  const givesSameSizes =
    (width === null) === (object.width === null) && (height === null) === (object.height === null);
  if (proportion === 1 || (givesSameSizes && !(RESIZE in object))) {
    const settled = { ...interpolate(object, props, proportion, interpolators) } as T & {
      [RESIZE]?: ImageResize;
    };
    delete settled[RESIZE];
    return settled;
  }
  const state = interpolate<T>(object, blendedProps as Partial<T>, proportion, interpolators);
  return {
    ...state,
    width,
    height,
    [RESIZE]: { from: object, progress: proportion },
  } as ImageState<T>;
}
