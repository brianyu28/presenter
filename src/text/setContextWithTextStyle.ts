import {
  CanvasContextType,
  UnifiedCanvasContext,
} from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import { TextStyle } from "../types/TextStyle";
import { getRgbStringForColor } from "../utils/color/getRgbStringForColor";
import { getFont } from "./getFont";
import { getLetterSpacingInPixels } from "./getLetterSpacingInPixels";

export function setContextWithTextStyle(
  ctx: UnifiedCanvasContext,
  textStyle: TextStyle,
  opacity: number = 1,
) {
  ctx.context.fillStyle = getRgbStringForColor(textStyle.color, opacity);
  ctx.context.font = getFont(textStyle);
  ctx.context.letterSpacing = `${getLetterSpacingInPixels(textStyle)}px`;

  if (ctx.type === CanvasContextType.Browser) {
    ctx.context.textRendering = textStyle.ligatures ? "optimizeLegibility" : "optimizeSpeed";
  } else {
    ctx.context.fontVariant = textStyle.ligatures ? "common-ligatures" : "no-common-ligatures";
  }
}
