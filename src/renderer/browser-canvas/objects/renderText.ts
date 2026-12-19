import { Rectangle } from "../../../objects/Rectangle";
import { Text } from "../../../objects/Text";
import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { TextUnit } from "../../../types/TextUnit";
import { assertNever } from "../../../utils/core/assertNever";
import { getParagraphOpacity } from "../../../utils/objects/text/getParagraphOpacity";
import { isTextBoxVisible } from "../../../utils/objects/text/getTextBoxStyle";
import { getUnitsLength } from "../../../utils/objects/text/getTextContentLength";
import { getTextScriptVariant } from "../../../utils/objects/text/getTextScriptVariant";
import { getTextStyleFromText } from "../../../utils/objects/text/getTextStyleFromText";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { drawWithOpacity } from "../utils/drawWithOpacity";
import { getTextBox, TextBox } from "../utils/text/getTextBox";
import { setContextWithTextStyle } from "../utils/text/setContextWithTextStyle";
import { renderRectangle } from "./renderRectangle";

export const renderText: BrowserCanvasObjectRenderer<Text> = (args) => {
  const { ctx, object: text, opacity } = args;
  const targetOpacity = text.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  const box = getTextBox(text, ctx);
  if (!isTextBoxVisible(box.style)) {
    drawText(ctx, text, box, targetOpacity);
    return;
  }

  // The box and text share an opacity, so that the box doesn't show through partly transparent text
  drawWithOpacity(ctx, targetOpacity, (ctx, opacity) => {
    const { backgroundColor, borderColor, borderWidth, cornerRadius } = box.style;
    renderRectangle({
      ...args,
      ctx,
      opacity,
      object: Rectangle({
        anchor: Anchor.TOP_LEFT,
        cornerRadius,
        fillColor: backgroundColor,
        height: box.bounds.size.height,
        strokeColor: borderColor,
        strokeWidth: borderWidth,
        width: box.bounds.size.width,
        x: box.bounds.origin.x,
        y: box.bounds.origin.y,
      }),
    });
    drawText(ctx, text, box, opacity);
  });
};

function drawText(
  ctx: UnifiedCanvasContext,
  text: Text,
  { block: { lines, size }, textOrigin: origin }: TextBox,
  targetOpacity: number,
) {
  const style = getTextStyleFromText(text);

  function drawUnit(
    { text: unitText, ...unitStyle }: TextUnit,
    x: number,
    baselineY: number,
    unitOpacity: number,
  ) {
    const combinedStyle = { ...style, ...unitStyle };
    setContextWithTextStyle(ctx, combinedStyle, unitOpacity);
    ctx.context.fillText(
      unitText,
      x,
      baselineY + getTextScriptVariant(combinedStyle).baselineShift,
    );
  }

  // Text is laid out in full even if only part of it is shown, so that it doesn't move as it appears
  let remainingLength = text.length ?? Infinity;

  for (const line of lines) {
    if (remainingLength <= 0) {
      break;
    }

    // Paragraphs that aren't shown still count towards `length`
    const lineOpacity = targetOpacity * getParagraphOpacity(text.paragraphs, line.paragraph);
    if (lineOpacity === 0) {
      remainingLength -= getUnitsLength(line.units) + line.trailingSpaces;
      continue;
    }

    const baselineY = origin.y + line.baseline;
    const lineX =
      origin.x +
      line.indent +
      getAlignmentOffset(text.alignment, size.width - line.indent - line.width);

    if (line.marker !== null) {
      drawUnit(line.marker, lineX - line.indent + line.markerIndent, baselineY, lineOpacity);
    }

    let x = lineX;
    for (const [unitIndex, unit] of line.units.entries()) {
      if (remainingLength <= 0) {
        break;
      }

      drawUnit({ ...unit, text: sliceText(unit.text, remainingLength) }, x, baselineY, lineOpacity);
      remainingLength -= unit.text.length;
      x += line.measurements[unitIndex]?.width ?? 0;
    }
    remainingLength -= line.trailingSpaces;
  }
}

/**
 * Returns the start of some text, up to a length in UTF-16 code units, as `length` counts, without
 * cutting a character like an emoji in half.
 */
function sliceText(text: string, length: number): string {
  let sliced = "";
  for (const character of text) {
    if (sliced.length + character.length > length) {
      break;
    }
    sliced += character;
  }
  return sliced;
}

/** Returns how far to move a line to the right, given the space left over beside it. */
function getAlignmentOffset(alignment: Alignment, extraWidth: number): number {
  switch (alignment) {
    case Alignment.LEFT:
      return 0;
    case Alignment.CENTER:
      return extraWidth / 2;
    case Alignment.RIGHT:
      return extraWidth;
    default:
      return assertNever(alignment);
  }
}
