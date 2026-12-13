import { Text } from "../../../objects/Text";
import { getTextLayout } from "../../../renderer/browser-canvas/utils/text/getTextLayout";
import { getTextUnitMeasurements } from "../../../renderer/browser-canvas/utils/text/getTextUnitMeasurements";
import { TextUnitMeasurement } from "../../../renderer/browser-canvas/utils/text/getTextUnitMeasurements";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getTextStyleFromText } from "../../../utils/objects/text/getTextStyleFromText";
import { getTextUnitsFromTextContent } from "../../../utils/objects/text/getTextUnitsFromTextContent";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getPptxText } from "../utils/getPptxText";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";

const TEXT_BOX_WIDTH_SCALE = 1.1;

const ALIGNMENT_ANCHORS = {
  [Alignment.LEFT]: Anchor.TOP_LEFT,
  [Alignment.CENTER]: Anchor.TOP,
  [Alignment.RIGHT]: Anchor.TOP_RIGHT,
} as const;

/** Position of each anchor as a fraction of the text's width */
const ALIGNMENT_OFFSETS = {
  [Alignment.LEFT]: 0,
  [Alignment.CENTER]: 0.5,
  [Alignment.RIGHT]: 1,
} as const;

export const renderText: PowerPointObjectRenderer<Text> = ({
  ctx,
  slide,
  object: text,
  opacity,
  pixelsPerInch,
  transform,
}) => {
  const targetOpacity = text.opacity * opacity;
  if (text.length === 0 || targetOpacity === 0) {
    return;
  }

  const { length } = text;
  const textUnits = getTextUnitsFromTextContent(text.text);
  const style = getTextStyleFromText(text);

  const sizes = getTextUnitMeasurements(textUnits, style, ctx);
  const layout = getTextLayout(sizes, text.lineSpacing);
  const bounds = getTransformedBoundingBox(
    Position({ x: text.x, y: text.y }),
    text.anchor,
    layout.size,
    transform,
  );

  // Make the text box slightly wider, so that text doesn't wrap if a font renders wider. The extra
  // space is wherever the text's alignment keeps the text itself in the same place.
  const box = getBoundingBox(
    Position({
      x: bounds.origin.x + bounds.size.width * ALIGNMENT_OFFSETS[text.alignment],
      y: bounds.origin.y,
    }),
    ALIGNMENT_ANCHORS[text.alignment],
    Size({ width: bounds.size.width * TEXT_BOX_WIDTH_SCALE, height: bounds.size.height }),
  );

  const pptxText = getPptxText({
    alignment: text.alignment,
    length,
    lineSpacing: getPptxLineSpacing(layout, sizes),
    opacity: targetOpacity,
    pixelsPerInch,
    scale: transform.scale,
    style,
    textUnits,
  });

  slide.addText(pptxText, { ...getPptxBounds(box, pixelsPerInch), margin: 0 });
};

/**
 * Gets the distance between lines as a multiple of the font's own line height, which PowerPoint
 * uses instead of the font size.
 */
function getPptxLineSpacing(
  { baselines }: ReturnType<typeof getTextLayout>,
  measurements: readonly (readonly TextUnitMeasurement[])[],
): number | null {
  const [firstBaseline] = baselines;
  const lastBaseline = baselines.at(-1);
  if (baselines.length < 2 || firstBaseline === undefined || lastBaseline === undefined) {
    return null;
  }

  const lineHeights = measurements.map((line) => Math.max(...line.map(({ height }) => height)));
  const averageHeight = lineHeights.reduce((sum, height) => sum + height, 0) / lineHeights.length;
  return (lastBaseline - firstBaseline) / (baselines.length - 1) / averageHeight;
}
