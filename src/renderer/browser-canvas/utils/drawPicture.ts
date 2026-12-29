import { Anchor } from "../../../types/Anchor";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getCoverSize, getPictureSize, Picture } from "../../../utils/image/getPictureSize";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { clampCornerRadius } from "../../../utils/objects/rectangle/clampCornerRadius";
import { getRoundedRectanglePath } from "../../../utils/objects/rectangle/getRoundedRectanglePath";
import { BrowserCanvasObjectRendererArgs } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";

interface PictureOptions {
  readonly box: BoundingBox;
  readonly cornerRadius: number;
  readonly opacity: number;
  readonly smooth?: boolean;
  /** Whether to crop a picture that's a different shape from the box, rather than stretch it. */
  readonly isCropped?: boolean;
}

/** Draws a picture in a box, which can have rounded corners. */
export function drawPicture(
  { createPath2D, ctx }: Pick<BrowserCanvasObjectRendererArgs<never>, "createPath2D" | "ctx">,
  picture: Picture,
  { box, cornerRadius, isCropped = false, opacity, smooth = true }: PictureOptions,
): void {
  const { context } = ctx;
  const pictureSize = getPictureSize(picture);
  const drawnBox = isCropped ? getCoverBox(pictureSize, box) : box;
  const isPastBox =
    drawnBox.size.width - box.size.width > 0.5 || drawnBox.size.height - box.size.height > 0.5;
  const radius = clampCornerRadius(cornerRadius, box.size);

  context.save();
  if (radius > 0 || isPastBox) {
    context.clip(getRoundedRectanglePath(box.origin, box.size, radius, createPath2D).path.path);
  }
  context.globalAlpha = opacity;
  context.imageSmoothingEnabled = smooth;
  // Chrome takes far longer to enlarge an image with "high", for a difference that's hard to see
  context.imageSmoothingQuality = isEnlarged(ctx, pictureSize, drawnBox.size) ? "medium" : "high";
  context.drawImage(
    picture,
    drawnBox.origin.x,
    drawnBox.origin.y,
    drawnBox.size.width,
    drawnBox.size.height,
  );
  context.restore();
}

/** Returns a box around the middle of another that a picture covers all of. */
function getCoverBox(picture: Size, { origin, size }: BoundingBox): BoundingBox {
  const center = Position({ x: origin.x + size.width / 2, y: origin.y + size.height / 2 });
  return getBoundingBox(center, Anchor.CENTER, getCoverSize(picture, size));
}

/** Whether a picture is drawn with more pixels than it has, at the canvas's own resolution. */
function isEnlarged({ context }: UnifiedCanvasContext, picture: Size, size: Size): boolean {
  const { a, b, c, d } = context.getTransform();
  return (
    size.width * Math.hypot(a, b) > picture.width || size.height * Math.hypot(c, d) > picture.height
  );
}
