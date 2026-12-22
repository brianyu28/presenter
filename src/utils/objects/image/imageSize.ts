import { Image } from "../../../objects/Image";
import type { UnifiedImage } from "../../../renderer/browser-canvas/types/UnifiedImage";
import { Animate } from "../../../types/Animate";
import { Size } from "../../../types/Size";
import { SlideObject } from "../../../types/SlideObject";
import { interpolate } from "../../interpolate/interpolate";

/** Where an image's state keeps what it's resizing from, partway through an animation. */
const RESIZE = Symbol("presenter.imageResize");

interface ImageResize {
  readonly from: ImageState;
  readonly progress: number;
}

type ImageState = Image & { readonly [RESIZE]?: ImageResize };

/**
 * Returns the size that an image is drawn at, taking whichever of its width and height it leaves
 * out from its file. Returns `null` if that depends on a file that hasn't loaded.
 */
export function getImageSize(
  image: Image,
  imageById: Readonly<Record<string, UnifiedImage>>,
): Size | null {
  const resize = (image as ImageState)[RESIZE];
  const to = getSettledSize(image, imageById);
  if (resize === undefined) {
    return to;
  }
  const from = getImageSize(
    { ...resize.from, imageId: image.imageId, imagePath: image.imagePath },
    imageById,
  );
  if (from === null || to === null) {
    return null;
  }
  // Easings can overshoot, but sizes can't be negative
  const blend = (a: number, b: number) => Math.max(0, a + (b - a) * resize.progress);
  return Size({ width: blend(from.width, to.width), height: blend(from.height, to.height) });
}

/** Returns an image's size without counting any resize that's under way. */
function getSettledSize(
  { height, imageId, imagePath, width }: Image,
  imageById: Readonly<Record<string, UnifiedImage>>,
): Size | null {
  if (width !== null && height !== null) {
    return Size({ width, height });
  }
  const file = imageById[imageId || imagePath || ""]?.image;
  const fileWidth = file?.naturalWidth || file?.width || 0;
  const fileHeight = file?.naturalHeight || file?.height || 0;
  if (fileWidth === 0 || fileHeight === 0) {
    return null;
  }
  if (width !== null) {
    return Size({ width, height: (width * fileHeight) / fileWidth });
  }
  if (height !== null) {
    return Size({ width: (height * fileWidth) / fileHeight, height });
  }
  return Size({ width: fileWidth, height: fileHeight });
}

/**
 * Returns the state of an image partway through an animation. When the animation changes which of
 * its width and height are given, the sizes to blend depend on its file, so the state keeps what
 * it's resizing from for `getImageSize` to blend.
 */
export function animateImage(
  object: Image,
  props: Partial<Image>,
  proportion: number,
  interpolators: Animate<SlideObject>["interpolators"],
): Image {
  const { width = object.width, height = object.height, ...blendedProps } = props;
  const isResizing = "width" in props || "height" in props;
  if (!isResizing || proportion === 0) {
    return interpolate(object, props, proportion, interpolators);
  }
  const givesSameSizes =
    (width === null) === (object.width === null) && (height === null) === (object.height === null);
  if (proportion === 1 || (givesSameSizes && !(RESIZE in object))) {
    const settled = { ...interpolate(object, props, proportion, interpolators) } as Image & {
      [RESIZE]?: ImageResize;
    };
    delete settled[RESIZE];
    return settled;
  }
  const state = interpolate<Image>(object, blendedProps, proportion, interpolators);
  return {
    ...state,
    width,
    height,
    [RESIZE]: { from: object, progress: proportion },
  } as ImageState;
}
