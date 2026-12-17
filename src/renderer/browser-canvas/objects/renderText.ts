import { Text } from "../../../objects/Text";
import { Alignment } from "../../../types/Alignment";
import { Position } from "../../../types/Position";
import { TextUnit } from "../../../types/TextUnit";
import { assertNever } from "../../../utils/core/assertNever";
import { getBoundingBox } from "../../../utils/layout/getBoundingBox";
import { getParagraphOpacity } from "../../../utils/objects/text/getParagraphOpacity";
import { getUnitsLength } from "../../../utils/objects/text/getTextContentLength";
import { getTextScriptVariant } from "../../../utils/objects/text/getTextScriptVariant";
import { getTextStyleFromText } from "../../../utils/objects/text/getTextStyleFromText";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { getTextBlock } from "../utils/text/getTextBlock";
import { setContextWithTextStyle } from "../utils/text/setContextWithTextStyle";

export const renderText: BrowserCanvasObjectRenderer<Text> = ({ ctx, object: text, opacity }) => {
  const targetOpacity = text.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  const style = getTextStyleFromText(text);
  const { lines, size } = getTextBlock(text, ctx);
  const { origin } = getBoundingBox(Position({ x: text.x, y: text.y }), text.anchor, size);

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

      drawUnit({ ...unit, text: unit.text.slice(0, remainingLength) }, x, baselineY, lineOpacity);
      remainingLength -= unit.text.length;
      x += line.measurements[unitIndex]?.width ?? 0;
    }
    remainingLength -= line.trailingSpaces;
  }
};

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
