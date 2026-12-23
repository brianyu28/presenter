import { Image } from "../../../objects/Image";
import { Position } from "../../../types/Position";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getImageSize } from "../../../utils/objects/image/imageSize";
import { clampCornerRadius } from "../../../utils/objects/rectangle/clampCornerRadius";
import { getRoundedRectanglePath } from "../../../utils/objects/rectangle/getRoundedRectanglePath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";

export const renderImage: BrowserCanvasObjectRenderer<Image> = ({
  ctx,
  imageById,
  loadMissingImage,
  object: image,
  opacity,
  createPath2D,
}) => {
  const imageId =
    image.imageId != null && image.imageId.length > 0 ? image.imageId : image.imagePath;
  if (imageId == null) {
    return;
  }

  const imageData = imageById[imageId];
  if (imageData === undefined) {
    if (imageId === image.imagePath) {
      loadMissingImage?.(imageId);
    }
    return;
  }

  const size = getImageSize(image, imageById);
  if (size === null) {
    return;
  }
  const boundingBox = getBoundingBox(Position({ x: image.x, y: image.y }), image.anchor, size);

  ctx.context.save();

  const cornerRadius = clampCornerRadius(image.cornerRadius, boundingBox.size);
  if (cornerRadius > 0) {
    const roundedRectPath = getRoundedRectanglePath(
      boundingBox.origin,
      boundingBox.size,
      cornerRadius,
      createPath2D,
    );

    ctx.context.clip(roundedRectPath.path.path);
  }

  ctx.context.globalAlpha = opacity * image.opacity;
  ctx.context.imageSmoothingEnabled = image.smooth;
  ctx.context.imageSmoothingQuality = "high";

  ctx.context.drawImage(
    imageData.image,
    boundingBox.origin.x,
    boundingBox.origin.y,
    boundingBox.size.width,
    boundingBox.size.height,
  );

  // Restore opacity state
  ctx.context.restore();
};
