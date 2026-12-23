import { Spotlight } from "../../../objects/Spotlight";
import { BoundingBox } from "../../../types/BoundingBox";
import { Size } from "../../../types/Size";
import { invert, transformBox } from "../../../utils/layout/affine";
import { getSpotlightPath } from "../../../utils/objects/spotlight/getSpotlightPath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { fillPath } from "../utils/fillPath";

export const renderSpotlight: BrowserCanvasObjectRenderer<Spotlight> = ({
  createPath2D,
  ctx,
  object: spotlight,
  opacity,
}) => {
  const targetOpacity = spotlight.opacity * opacity;
  if (targetOpacity === 0 || spotlight.color.alpha === 0) {
    return;
  }

  // Covers the whole canvas, whatever the spotlight is in and however big the slide is drawn
  const { a, b, c, d, e, f } = ctx.context.getTransform();
  const { height, width } = ctx.context.canvas;
  const inverse = invert([a, b, c, d, e, f]);
  if (inverse === null) {
    return;
  }
  const bounds = transformBox(inverse, BoundingBox({ size: Size({ width, height }) }));
  const path = getSpotlightPath(spotlight, bounds, createPath2D);
  fillPath({ ctx, path, color: spotlight.color, opacity: targetOpacity });
};
