import { Image } from "../../../objects/Image";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getImageSize } from "../../../utils/objects/image/imageSize";
import { clampCornerRadius } from "../../../utils/objects/rectangle/clampCornerRadius";
import { getRoundedRectanglePath } from "../../../utils/objects/rectangle/getRoundedRectanglePath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";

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
    loadMissingImage?.(imageId, imageId === image.imagePath ? imageId : null);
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
  // Chrome takes far longer to enlarge an image with "high", for a difference that's hard to see
  ctx.context.imageSmoothingQuality = isEnlarged(ctx, imageData.image, boundingBox.size)
    ? "medium"
    : "high";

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

/** Whether an image is drawn with more pixels than its file has, at the canvas's own resolution. */
function isEnlarged({ context }: UnifiedCanvasContext, file: HTMLImageElement, size: Size) {
  const { a, b, c, d } = context.getTransform();
  return size.width * Math.hypot(a, b) > file.width || size.height * Math.hypot(c, d) > file.height;
}
