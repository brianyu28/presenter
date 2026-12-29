import { Image } from "../../../objects/Image";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { drawPicture } from "../utils/drawPicture";

export const renderImage: BrowserCanvasObjectRenderer<Image> = (args) => {
  const { imageById, loadMissingImage, object: image, opacity } = args;
  if (!image.src) {
    return;
  }

  const imageData = imageById[image.src];
  if (imageData === undefined) {
    loadMissingImage?.(image.src);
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
