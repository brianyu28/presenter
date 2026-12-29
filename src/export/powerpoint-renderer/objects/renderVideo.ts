import { existsSync } from "fs";

import { Video } from "../../../objects/Video";
import { drawPicture } from "../../../renderer/browser-canvas/utils/drawPicture";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { isUrl } from "../../../utils/image/isUrl";
import { getImageSize } from "../../../utils/objects/image/imageSize";
import { findVideoStill } from "../../../utils/objects/video/videoStills";
import { createPath2D } from "../../utils/createPath2D";
import { getImagePath } from "../../utils/getImagePath";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { drawImageOnce } from "../utils/drawImageOnce";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";
import { removeInvalidCharacters } from "../utils/removeInvalidCharacters";

/** Files that PowerPoint plays on every computer. */
const SUPPORTED_FILE = /\.(mp4|m4v|mov)$/i;

/** Adds a video that plays when it's clicked, with the frame that it's at until then. */
export const renderVideo: PowerPointObjectRenderer<Video> = ({
  imageById,
  object: video,
  opacity,
  pixelsPerInch,
  renderAsImage,
  resourcePathPrefix,
  slide,
  transform,
}) => {
  const targetOpacity = video.opacity * opacity;
  const size = getImageSize(video, imageById);
  if (targetOpacity === 0 || size === null || size.width === 0 || size.height === 0) {
    return;
  }

  const path = getImagePath(video.src ?? "", resourcePathPrefix);
  const still = findVideoStill(video, imageById);
  // PowerPoint can't have see-through videos
  const canPlay = SUPPORTED_FILE.test(path) && !isUrl(path) && existsSync(path);
  if (!canPlay || still === undefined || targetOpacity < 1) {
    renderAsImage(video, transform, opacity);
    return;
  }

  const bounds = getTransformedBoundingBox(
    Position({ x: video.x, y: video.y }),
    video.anchor,
    size,
    transform,
  );
  const coverSize = Size({ width: Math.ceil(size.width), height: Math.ceil(size.height) });
  const cover = drawImageOnce(still, coverSize, (ctx) =>
    drawPicture({ createPath2D, ctx }, still.image, {
      box: BoundingBox({ size: coverSize }),
      cornerRadius: 0,
      isCropped: true,
      opacity: 1,
    }),
  );
  slide.addMedia({
    ...getPptxBounds(bounds, pixelsPerInch),
    type: "video",
    path,
    extn: path.split(".").at(-1)!.toLowerCase(),
    cover,
    objectName: removeInvalidCharacters(video.description ?? "Video"),
  });
};
