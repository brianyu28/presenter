import { Rectangle } from "../../../objects/Rectangle";
import { Text } from "../../../objects/Text";
import type { UnifiedCanvasContext } from "../../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { getTextBlock, TextBlock } from "../../../text/getTextBlock";
import { getTextBox } from "../../../text/getTextBox";
import {
  getTextBoxStyle,
  getVerticalAlignmentFraction,
  isTextBoxVisible,
} from "../../../text/getTextBoxStyle";
import { getTextContent } from "../../../text/getTextContent";
import { getTextLines } from "../../../text/getTextLines";
import { getTextStyleFromText } from "../../../text/getTextStyleFromText";
import { getTextUnitMeasurements } from "../../../text/getTextUnitMeasurements";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { BoundingBox } from "../../../types/BoundingBox";
import { Position } from "../../../types/Position";
import { Size } from "../../../types/Size";
import { VerticalAlignment } from "../../../types/VerticalAlignment";
import { isGradient, isVisible } from "../../../utils/gradient/fill";
import { Affine, transformBox } from "../../../utils/layout/affine";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { clampCornerRadius } from "../../../utils/objects/rectangle/clampCornerRadius";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { getPptxBounds } from "../utils/getPptxBounds";
import { getPptxFillColor } from "../utils/getPptxFillColor";
import { getPptxStroke } from "../utils/getPptxStroke";
import { getPptxText } from "../utils/getPptxText";
import { getTransformedBoundingBox } from "../utils/getTransformedBoundingBox";
import {
  getInchesFromPixels,
  getPointsFromPixels,
  PPTX_FONT_SCALE,
} from "../utils/getUnitsFromPixels";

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

/** Moves boxes around phrases in text to where PowerPoint draws them, with smaller text. */
export function getPptxPhraseBounds(
  bounds: BoundingBox[],
  text: Text,
  ctx: UnifiedCanvasContext,
): BoundingBox[] {
  const { block, textOrigin } = getTextBox(text, ctx);
  const x = textOrigin.x + block.size.width * ALIGNMENT_OFFSETS[text.alignment];
  const y =
    textOrigin.y + block.size.height * getVerticalAlignmentFraction(getVerticalAlignment(text));
  const scale = PPTX_FONT_SCALE;
  const transform: Affine = [scale, 0, 0, scale, x * (1 - scale), y * (1 - scale)];
  return bounds.map((box) => transformBox(transform, box));
}

export const renderText: PowerPointObjectRenderer<Text> = (args) => {
  const { ctx, object: text, opacity, pixelsPerInch, slide, transform } = args;
  const targetOpacity = text.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  if (isBoxed(text)) {
    renderTextBox(args);
    return;
  }
  if (text.length === 0 || text.paragraphs === 0) {
    return;
  }

  // Objects from libraries created before `width` was introduced might omit it
  const isWrapped = (text.width ?? null) !== null;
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

  const pptxText = getPptxTextForBlock(args, block, targetOpacity);
  slide.addText(pptxText, {
    ...getPptxBounds(box, pixelsPerInch),
    margin: 0,
    valign: getVerticalAlignment(text),
    // Text with a `maxWidth` already has line breaks where it wraps
    ...(!isWrapped && (text.maxWidth ?? null) !== null ? { wrap: false } : {}),
  });
};

/**
 * Returns which part of the text stays in place, since PowerPoint's text is slightly smaller, and
 * could wrap onto more or fewer lines.
 */
function getVerticalAlignment(text: Text): VerticalAlignment {
  // Objects from libraries created before these were introduced might omit them
  const { anchor, length, paragraphs = null, width = null } = text;
  if (width === null && !isBoxed(text)) {
    return VerticalAlignment.MIDDLE;
  }
  // Text that's partially shown has fewer lines, but is in the same place as when it's all shown
  if (length !== null || paragraphs !== null) {
    return VerticalAlignment.TOP;
  }
  if (isBoxed(text)) {
    const { height, verticalAlignment } = getTextBoxStyle(text);
    return height === null ? VerticalAlignment.MIDDLE : verticalAlignment;
  }
  switch (anchor) {
    case Anchor.LEFT:
    case Anchor.CENTER:
    case Anchor.RIGHT:
      return VerticalAlignment.MIDDLE;
    case Anchor.BOTTOM_LEFT:
    case Anchor.BOTTOM:
    case Anchor.BOTTOM_RIGHT:
      return VerticalAlignment.BOTTOM;
    default:
      return VerticalAlignment.TOP;
  }
}

/** Whether text is in a box that it doesn't just fit. */
function isBoxed(text: Text): boolean {
  const style = getTextBoxStyle(text);
  return (
    isTextBoxVisible(style) || style.height !== null || style.paddingX !== 0 || style.paddingY !== 0
  );
}

/**
 * Adds text that has a box as one PowerPoint shape, with the box's fill and outline. The shape is
 * exactly as big as the box, and its margins place the text where it is in the box.
 */
const renderTextBox: PowerPointObjectRenderer<Text> = (args) => {
  const { ctx, object: text, opacity, pixelsPerInch, powerpoint, slide, transform } = args;
  const targetOpacity = text.opacity * opacity;
  const { block, bounds: localBounds, style: boxStyle, textOrigin } = getTextBox(text, ctx);
  const { scale } = transform;
  const bounds = getTransformedBoundingBox(
    Position({ x: text.x, y: text.y }),
    text.anchor,
    localBounds.size,
    transform,
  );

  // Where the text is in the box, in slide pixels
  const textLeft = (textOrigin.x - localBounds.origin.x) * scale;
  const textTop = (textOrigin.y - localBounds.origin.y) * scale;
  const textWidth = block.size.width * scale;
  const paddingY = boxStyle.paddingY * scale;

  // PowerPoint's text is slightly smaller, so wrapped text needs a narrower space to wrap in the same
  // places. Its alignment determines which side of the space stays in the same place.
  const isWrapped = (text.width ?? null) !== null;
  const wrapWidth = isWrapped ? textWidth * PPTX_FONT_SCALE : textWidth;
  const marginLeft = textLeft + (textWidth - wrapWidth) * ALIGNMENT_OFFSETS[text.alignment];
  const marginRight = bounds.size.width - marginLeft - wrapWidth;

  // Text that's partly shown has fewer lines in PowerPoint, so it starts where it does on the slide
  const isPartlyShown = text.length !== null || (text.paragraphs ?? null) !== null;
  const marginTop = isPartlyShown ? textTop : paddingY;

  const isTextShown = text.length !== 0 && text.paragraphs !== 0;
  const cornerRadius = clampCornerRadius(boxStyle.cornerRadius * scale, bounds.size);
  const toPoints = (pixels: number) => getPointsFromPixels(Math.max(0, pixels), pixelsPerInch);

  const { backgroundColor, borderColor, borderWidth } = boxStyle;
  // `pptxgenjs` can't add gradients, so the box goes behind the text as an image
  const isBoxImage = isGradient(backgroundColor);
  if (isBoxImage) {
    const { origin, size } = localBounds;
    const box = Rectangle({
      ...{ ...origin, ...size, cornerRadius: boxStyle.cornerRadius, opacity: text.opacity },
      ...{ fillColor: backgroundColor, strokeColor: borderColor, strokeWidth: borderWidth },
    });
    args.renderAsImage(box, transform, opacity);
  }

  slide.addText(isTextShown ? getPptxTextForBlock(args, block, targetOpacity) : "", {
    ...getPptxBounds(bounds, pixelsPerInch),
    shape: cornerRadius > 0 ? powerpoint.ShapeType.roundRect : powerpoint.ShapeType.rect,
    rectRadius: getInchesFromPixels(cornerRadius, pixelsPerInch),
    ...(!isBoxImage && isVisible(backgroundColor)
      ? { fill: getPptxFillColor(backgroundColor, targetOpacity) }
      : {}),
    line: getPptxStroke(
      borderColor,
      targetOpacity,
      isBoxImage ? 0 : borderWidth * scale,
      pixelsPerInch,
    ),
    // PowerPoint's margins go left, right, bottom, then top
    margin: [toPoints(marginLeft), toPoints(marginRight), toPoints(paddingY), toPoints(marginTop)],
    valign: getVerticalAlignment(text),
    wrap: isWrapped,
  });
};

/** Returns text's lines as PowerPoint text, with the same line spacing that they have on the slide. */
function getPptxTextForBlock(
  {
    ctx,
    getHyperlink,
    object: text,
    pixelsPerInch,
    transform,
  }: Parameters<PowerPointObjectRenderer<Text>>[0],
  block: TextBlock,
  targetOpacity: number,
) {
  const style = getTextStyleFromText(text);
  // PowerPoint only wraps text that has a width. Text with a `maxWidth` wraps where it does on the
  // slide instead, since a box that's exactly as wide as its longest line might wrap it again.
  const isWrappedByPowerPoint = (text.width ?? null) !== null;
  const lines = getTextLines(getTextContent(text)).map((line, lineIndex) => {
    const [measurements = []] = getTextUnitMeasurements([line.units], style, ctx);
    // PowerPoint's line spacing is a multiple of the font's own line height, not the font size
    const lineAdvance = Math.max(...measurements.map((unit) => unit.lineAdvance));
    const lineHeight =
      Math.max(...measurements.map((unit) => unit.top)) +
      Math.max(...measurements.map((unit) => unit.bottom));
    return {
      ...line,
      rows: isWrappedByPowerPoint
        ? [{ trailingSpaces: 0, units: line.units }]
        : block.lines.filter((row) => row.lineIndex === lineIndex),
      lineSpacing:
        block.lines.length < 2 || lineHeight === 0
          ? null
          : (text.lineSpacing * lineAdvance) / lineHeight,
    };
  });

  return getPptxText({
    alignment: text.alignment,
    getHyperlink,
    length: text.length,
    lines,
    opacity: targetOpacity,
    // Objects from libraries created before `paragraphs` was introduced might omit it
    paragraphs: text.paragraphs ?? null,
    pixelsPerInch,
    scale: transform.scale,
    style,
  });
}
