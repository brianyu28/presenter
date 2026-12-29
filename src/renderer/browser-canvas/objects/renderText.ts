import { Rectangle } from "../../../objects/Rectangle";
import { Text } from "../../../objects/Text";
import { getDrawnLines } from "../../../text/getDrawnLines";
import { getTextBox, TextBox } from "../../../text/getTextBox";
import { isTextBoxVisible } from "../../../text/getTextBoxStyle";
import { getTextDecorations, hasTextDecorations } from "../../../text/getTextDecorations";
import { getTextScriptVariant } from "../../../text/getTextScriptVariant";
import { getTextStyleFromText } from "../../../text/getTextStyleFromText";
import { setContextWithTextStyle } from "../../../text/setContextWithTextStyle";
import { Anchor } from "../../../types/Anchor";
import { getRgbStringForColor } from "../../../utils/color/getRgbStringForColor";
import { getOwnDrawnBox } from "../../../utils/layout/getDrawnBox";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";
import { UnifiedCanvasContext } from "../types/UnifiedCanvasContext";
import { drawWithOpacity } from "../utils/drawWithOpacity";
import { renderRectangle } from "./renderRectangle";

export const renderText: BrowserCanvasObjectRenderer<Text> = (args) => {
  const { ctx, object: text, opacity, originalObject } = args;
  const targetOpacity = text.opacity * opacity;
  if (targetOpacity === 0) {
    return;
  }

  const box = getTextBox(text, ctx);
  const isBoxVisible = isTextBoxVisible(box.style);
  if (!isBoxVisible && !hasTextDecorations(text, box)) {
    drawText(ctx, text, box, targetOpacity);
    return;
  }

  // Everything shares an opacity, so that the box doesn't show through partly transparent text, and
  // the lines through text aren't darker where they cross its letters
  const getBox = () => getOwnDrawnBox(args.object, args, originalObject);
  drawWithOpacity(ctx, targetOpacity, getBox, (ctx, opacity) => {
    const { backgroundColor, borderColor, borderWidth, cornerRadius } = box.style;
    if (isBoxVisible) {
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
    }
    drawText(ctx, text, box, opacity);
  });
};

function drawText(ctx: UnifiedCanvasContext, text: Text, box: TextBox, opacity: number) {
  const style = getTextStyleFromText(text);

  for (const line of getDrawnLines(text, box)) {
    for (const { unit, x } of line.marker === null ? line.units : [line.marker, ...line.units]) {
      const { text: unitText, ...unitStyle } = unit;
      const combinedStyle = { ...style, ...unitStyle };
      setContextWithTextStyle(ctx, combinedStyle, opacity * line.opacity);
      ctx.context.fillText(
        unitText,
        x,
        line.baselineY + getTextScriptVariant(combinedStyle).baselineShift,
      );
    }
    for (const { color, left, right, thickness, top } of getTextDecorations(line, style, ctx)) {
      ctx.context.fillStyle = getRgbStringForColor(color, opacity * line.opacity);
      ctx.context.fillRect(left, top, right - left, thickness);
    }
  }
}
