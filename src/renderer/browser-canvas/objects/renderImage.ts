import { Image } from "../../../objects/Image";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawPicture } from "../utils/drawPicture";

export const renderImage: BrowserCanvasObjectRenderer<Image> = (args) => {
  const { imageById, loadMissingImage, object: image, opacity } = args;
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

  const box = args.place.getBox();
  if (box === null) {
    return;
  }
  drawPicture(args, imageData.image, {
    box,
    cornerRadius: image.cornerRadius,
    opacity: opacity * image.opacity,
    smooth: image.smooth,
  });
};
