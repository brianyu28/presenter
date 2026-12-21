import { SVG } from "../../../objects/SVG";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";

export const renderSvg: BrowserCanvasObjectRenderer<SVG> = ({
  ctx,
  imageById,
  loadMissingImage,
  object: svg,
  opacity,
}) => {
  const targetOpacity = svg.opacity * opacity;
  if (targetOpacity === 0 || !svg.svg) {
    return;
  }

  const imageData = imageById[svg.svg];
  if (imageData === undefined) {
    loadMissingImage?.(svg.svg);
    return;
  }

  const boundingBox = getBoundingBox(
    Position({ x: svg.x, y: svg.y }),
    svg.anchor,
    Size({ width: svg.width, height: svg.height }),
  );

  ctx.context.save();
  ctx.context.globalAlpha = targetOpacity;
  ctx.context.drawImage(
    imageData.image,
    boundingBox.origin.x,
    boundingBox.origin.y,
    boundingBox.size.width,
    boundingBox.size.height,
  );
  ctx.context.restore();
};
