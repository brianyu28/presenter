import { Dimming } from "../../../objects/Dimming";
import { BoundingBox } from "../../../types/BoundingBox";
import { Size } from "../../../types/Size";
import { invert, transformBox } from "../../../utils/layout/affine";
import { getDimmingPath } from "../../../utils/objects/dimming/getDimmingPath";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { fillPath } from "../utils/fillPath";

export const renderDimming: BrowserCanvasObjectRenderer<Dimming> = ({
  createPath2D,
  ctx,
  object: dimming,
  opacity,
}) => {
  const targetOpacity = dimming.opacity * opacity;
  if (targetOpacity === 0 || dimming.color.alpha === 0) {
    return;
  }

  // Covers the whole canvas, whatever the object is in and however big the slide is drawn
  const { a, b, c, d, e, f } = ctx.context.getTransform();
  const { height, width } = ctx.context.canvas;
  const inverse = invert([a, b, c, d, e, f]);
  if (inverse === null) {
    return;
  }
  const bounds = transformBox(inverse, BoundingBox({ size: Size({ width, height }) }));
  const path = getDimmingPath(dimming, bounds, createPath2D);
  fillPath({ ctx, path, color: dimming.color, opacity: targetOpacity });
};
