import type pptxgen from "pptxgenjs";

import { getFillStyle } from "../../../renderer/browser-canvas/utils/getFillStyle";
import { BoundingBox } from "../../../types/BoundingBox";
import { Fill } from "../../../types/Fill";
import { Size } from "../../../types/Size";
import { isGradient } from "../../../utils/gradient/fill";
import { drawImageOnce } from "./drawImageOnce";
import { getPptxFillColor } from "./getPptxFillColor";

/** Returns a slide's background, which is an image for a gradient, since `pptxgenjs` can't add those. */
export function getPptxBackground(fill: Fill, size: Size): pptxgen.BackgroundProps {
  if (!isGradient(fill)) {
    return getPptxFillColor(fill);
  }
  const data = drawImageOnce(fill, size, ({ context }) => {
    context.fillStyle = getFillStyle(context, fill, 1, () => BoundingBox({ size }));
    context.fillRect(0, 0, size.width, size.height);
  });
  return { data };
}
