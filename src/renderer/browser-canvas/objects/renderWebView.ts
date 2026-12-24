import { WebView } from "../../../objects/WebView";
import { Color } from "../../../types/Color";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { clampCornerRadius } from "../../../utils/objects/rectangle/clampCornerRadius";
import { getRoundedRectanglePath } from "../../../utils/objects/rectangle/getRoundedRectanglePath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { UnifiedImage } from "../types/UnifiedImage";

/** Fills in for a web view without a poster in previews, where the slide should still show through. */
const PLACEHOLDER_COLOR = Color(128, 128, 128, 0.35);

/**
 * Shows a web view live, by moving its elements to where it is on the canvas. Pictures of slides,
 * like exports and the navigator's previews, have its poster instead.
 */
export const renderWebView: BrowserCanvasObjectRenderer<WebView> = ({
  createPath2D,
  ctx,
  drawnBy,
  imageById,
  loadMissingImage,
  object: view,
  opacity: parentOpacity,
  originalObject,
  webViews,
}) => {
  const { context } = ctx;
  const { poster } = view;
  const size = Size({ width: view.width, height: view.height });
  const { origin } = getBoundingBox(Position({ x: view.x, y: view.y }), view.anchor, size);
  const opacity = parentOpacity * view.opacity;

  context.save();
  context.translate(origin.x + size.width / 2, origin.y + size.height / 2);
  context.rotate((view.rotation * Math.PI) / 180);
  context.translate(-size.width / 2, -size.height / 2);

  const getPath = () =>
    getRoundedRectanglePath(
      Position({ x: 0, y: 0 }),
      size,
      clampCornerRadius(view.cornerRadius, size),
      createPath2D,
    ).path.path;

  if (webViews?.show({ ctx, drawnBy, object: view, opacity, originalObject })) {
    if (view.layer === "below" && opacity > 0) {
      cutHole(ctx, getPath(), opacity);
    }
  } else if (opacity > 0 && poster !== null) {
    const image = imageById[poster];
    if (image === undefined) {
      loadMissingImage?.(poster);
    } else {
      context.globalAlpha = opacity;
      context.clip(getPath());
      drawPoster(ctx, image, view);
    }
  } else if (opacity > 0 && webViews !== undefined) {
    context.globalAlpha = opacity;
    context.fillStyle = getRgbStringForColor(PLACEHOLDER_COLOR);
    context.fill(getPath());
  }
  context.restore();
};

/** Makes a canvas see-through where a web view is behind it, along with any canvases it goes on. */
function cutHole(ctx: UnifiedCanvasContext, path: Path2D, opacity: number): void {
  const transform = ctx.context.getTransform();
  for (
    let target: UnifiedCanvasContext | undefined = ctx, alpha = opacity;
    target !== undefined;
    alpha *= target.layerOf?.opacity ?? 1, target = target.layerOf?.ctx
  ) {
    const { context } = target;
    context.save();
    context.setTransform(transform);
    context.globalAlpha = alpha;
    context.globalCompositeOperation = "destination-out";
    context.fillStyle = "#000000";
    context.fill(path);
    context.restore();
    transform.e += target.layerOf?.origin.x ?? 0;
    transform.f += target.layerOf?.origin.y ?? 0;
  }
}

/** Draws an image that covers a web view's box, cropping it if it's a different shape. */
function drawPoster({ context }: UnifiedCanvasContext, { image }: UnifiedImage, view: WebView) {
  const { backgroundColor, height, strokeColor, strokeWidth, width } = view;
  const imageWidth = image.naturalWidth || image.width;
  const imageHeight = image.naturalHeight || image.height;
  context.fillStyle = getRgbStringForColor(backgroundColor);
  context.fillRect(0, 0, width, height);
  const scale = Math.max(width / imageWidth, height / imageHeight);
  const [drawnWidth, drawnHeight] = [imageWidth * scale, imageHeight * scale];
  context.drawImage(
    image,
    (width - drawnWidth) / 2,
    (height - drawnHeight) / 2,
    drawnWidth,
    drawnHeight,
  );
  if (strokeWidth > 0) {
    context.lineWidth = strokeWidth;
    context.strokeStyle = getRgbStringForColor(strokeColor);
    context.strokeRect(strokeWidth / 2, strokeWidth / 2, width - strokeWidth, height - strokeWidth);
  }
}
