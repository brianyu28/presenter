import { Video } from "../../../objects/Video";
import { findVideoStill, getVideoCover } from "../../../utils/objects/video/videoStills";
import {
  BrowserCanvasObjectRenderer,
  BrowserCanvasObjectRendererArgs,
} from "../types/BrowserCanvasObjectRenderer";
import { UnifiedImage } from "../types/UnifiedImage";
import { drawPicture } from "../utils/drawPicture";

/**
 * Draws the frame that a video is at. Pictures of slides, like exports and the navigator's previews,
 * have its poster or a frame that's loaded as an image instead.
 */
export const renderVideo: BrowserCanvasObjectRenderer<Video> = (args) => {
  const { ctx, drawnBy, object: video, opacity, originalObject, place, videos } = args;
  const totalOpacity = opacity * video.opacity;
  const frame = videos?.show({
    ctx,
    drawnBy,
    object: video,
    opacity: totalOpacity,
    originalObject,
  });
  const picture = frame ?? getStill(args, videos === undefined)?.image;
  const box = place.getBox();
  if (picture === undefined || box === null || totalOpacity === 0) {
    return;
  }
  drawPicture(args, picture, {
    box,
    cornerRadius: video.cornerRadius,
    isCropped: true,
    opacity: totalOpacity,
  });
};

/**
 * Returns the image of a video as it is now, or as it starts until the video itself has loaded. The
 * ones that builds end with are loaded by now, but there are too many to load during an animation.
 */
function getStill(
  { imageById, loadMissingImage, object: video }: BrowserCanvasObjectRendererArgs<Video>,
  isPicture: boolean,
): UnifiedImage | undefined {
  const still = isPicture ? findVideoStill(video, imageById) : undefined;
  if (still !== undefined) {
    return still;
  }
  const coverId = getVideoCover(video);
  const cover = imageById[coverId ?? ""];
  if (coverId !== null && cover === undefined) {
    loadMissingImage?.(coverId);
  }
  return cover;
}
