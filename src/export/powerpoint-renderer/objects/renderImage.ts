import { Image } from "../../../objects/Image";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { isUrl } from "../../../utils/image/isUrl";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";
import { removeInvalidCharacters } from "../utils/removeInvalidCharacters";

const SUPPORTED_FILE = /\.(png|jpe?g|gif)$/i;
const SUPPORTED_DATA_URL = /^data:image\/(png|jpe?g|gif);base64,/i;

export const renderImage: PowerPointObjectRenderer<Image> = ({
  imagePathById,
  slide,
  object: image,
  opacity,
  pixelsPerInch,
  renderAsImage,
  transform,
}) => {
  const targetOpacity = image.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  const imageId =
    image.imageId != null && image.imageId.length > 0 ? image.imageId : image.imagePath;
  const path = imageId == null ? undefined : imagePathById[imageId];
  if (path === undefined) {
    return;
  }

  // PowerPoint doesn't have rounded or unsmoothed images, and not every app that opens PowerPoint
  // files can show other image formats
  const isDataUrl = SUPPORTED_DATA_URL.test(path);
  const isSupported = isDataUrl || (!isUrl(path) && SUPPORTED_FILE.test(path));
  if (image.cornerRadius > 0 || !image.smooth || !isSupported) {
    renderAsImage(image, transform, opacity);
    return;
  }

  const bounds = getTransformedBoundingBox(
    Position({ x: image.x, y: image.y }),
    image.anchor,
    Size({ width: image.width, height: image.height }),
    transform,
  );

  slide.addImage({
    ...getPptxBounds(bounds, pixelsPerInch),
    ...(isDataUrl ? { data: path } : { path }),
    ...(image.description === null ? {} : { altText: removeInvalidCharacters(image.description) }),
    transparency: (1 - targetOpacity) * 100,
  });
};
