import { Size } from "../../types/Size";

/** An image, a video, or a canvas, which can all be drawn on another canvas. */
export type Picture = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;

/** Returns the size that a picture has by itself, which is 0 by 0 for one that hasn't loaded. */
export function getPictureSize(picture: Picture): Size {
  const { naturalWidth, naturalHeight, videoWidth, videoHeight } = picture as Partial<
    HTMLImageElement & HTMLVideoElement
  >;
  return Size({
    width: naturalWidth || videoWidth || picture.width || 0,
    height: naturalHeight || videoHeight || picture.height || 0,
  });
}

/** Returns how big to draw a picture for it to cover a box, which its longer side goes past. */
export function getCoverSize(picture: Size, box: Size): Size {
  const scale = Math.max(box.width / picture.width, box.height / picture.height);
  return Size({ width: picture.width * scale, height: picture.height * scale });
}
