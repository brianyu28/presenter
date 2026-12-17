import { Text } from "../../../objects/Text";
import { getTextBlock } from "../../../renderer/browser-canvas/utils/text/getTextBlock";
import { getTextUnitMeasurements } from "../../../renderer/browser-canvas/utils/text/getTextUnitMeasurements";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getTextLines } from "../../../utils/objects/text/getTextLines";
import { getTextStyleFromText } from "../../../utils/objects/text/getTextStyleFromText";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getPptxText } from "../utils/getPptxText";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";
import { PPTX_FONT_SCALE } from "../utils/getUnitsFromPixels";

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
  if (text.length === 0 || text.paragraphs === 0 || targetOpacity === 0) {
    return;
  }

  // Objects from libraries created before `width` was introduced might omit it
  const isWrapped = (text.width ?? null) !== null;
  const style = getTextStyleFromText(text);
  const block = getTextBlock(text, ctx);
  const bounds = getTransformedBoundingBox(
    Position({ x: text.x, y: text.y }),
    text.anchor,
    block.size,
    transform,
  );

  // PowerPoint wraps text itself, so that it can still be edited. Its text is slightly smaller, so it
  // needs a narrower box to wrap in the same places. Other text has a slightly wider box, so that it
  // doesn't wrap if a font renders wider. Either way, the text's alignment determines which part of
  // the box stays in the same place.
  const widthScale = isWrapped ? PPTX_FONT_SCALE : TEXT_BOX_WIDTH_SCALE;
  const box = getBoundingBox(
    Position({
      x: bounds.origin.x + bounds.size.width * ALIGNMENT_OFFSETS[text.alignment],
      y: bounds.origin.y,
    }),
    ALIGNMENT_ANCHORS[text.alignment],
    Size({ width: bounds.size.width * widthScale, height: bounds.size.height }),
  );

  const lines = getTextLines(text.text).map((line) => {
    const [measurements = []] = getTextUnitMeasurements([line.units], style, ctx);
    // PowerPoint's line spacing is a multiple of the font's own line height, not the font size
    const lineAdvance = Math.max(...measurements.map((unit) => unit.lineAdvance));
    const lineHeight =
      Math.max(...measurements.map((unit) => unit.top)) +
      Math.max(...measurements.map((unit) => unit.bottom));
    return {
      ...line,
      lineSpacing:
        block.lines.length < 2 || lineHeight === 0
          ? null
          : (text.lineSpacing * lineAdvance) / lineHeight,
    };
  });

  const pptxText = getPptxText({
    alignment: text.alignment,
    length: text.length,
    lines,
    opacity: targetOpacity,
    // Objects from libraries created before `paragraphs` was introduced might omit it
    paragraphs: text.paragraphs ?? null,
    pixelsPerInch,
    scale: transform.scale,
    style,
  });

  slide.addText(pptxText, {
    ...getPptxBounds(box, pixelsPerInch),
    margin: 0,
    ...(isWrapped ? { valign: getVerticalAlignment(text) } : {}),
  });
};

/** Returns which edge of the text stays in place if PowerPoint wraps it onto more or fewer lines. */
function getVerticalAlignment({ anchor, length, paragraphs }: Text): "bottom" | "middle" | "top" {
  // Text that's partially shown has fewer lines, but is in the same place as when it's all shown
  if (length !== null || (paragraphs ?? null) !== null) {
    return "top";
  }
  switch (anchor) {
    case Anchor.LEFT:
    case Anchor.CENTER:
    case Anchor.RIGHT:
      return "middle";
    case Anchor.BOTTOM_LEFT:
    case Anchor.BOTTOM:
    case Anchor.BOTTOM_RIGHT:
      return "bottom";
    default:
      return "top";
  }
}
