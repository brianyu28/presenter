import { Size } from "../../../../types/Size";
import { TextStyle } from "../../../../types/TextStyle";
import { TextUnit } from "../../../../types/TextUnit";
import { getLetterSpacingInPixels } from "../../../../utils/objects/text/getLetterSpacingInPixels";
import { getTextScriptVariant } from "../../../../utils/objects/text/getTextScriptVariant";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { getSizeFromTextMetrics } from "../getSizeFromTextMetrics";
import { setContextWithTextStyle } from "./setContextWithTextStyle";

/**
 * Font measurements for one styled text unit, in canvas pixels.
 *
 * The inherited `width` is the horizontal advance, while `height` is `top + bottom`. Letter spacing
 * after the last character of a line isn't included, since it isn't visible.
 */
export interface TextUnitMeasurement extends Size {
  /** Offset added to the line baseline when drawing; negative values move text upward. */
  readonly baselineShift: number;
  /** Distance from the line baseline to the bottom of the font bounds. */
  readonly bottom: number;
  /** Font size used to calculate the line box height. */
  readonly lineAdvance: number;
  /** Distance from the line baseline to the top of the font bounds. */
  readonly top: number;
}

export function getTextUnitMeasurements(
  textUnits: readonly (readonly TextUnit[])[],
  style: TextStyle,
  ctx: UnifiedCanvasContext,
): TextUnitMeasurement[][] {
  const sizes: TextUnitMeasurement[][] = [];

  for (const line of textUnits) {
    const lineSizes: TextUnitMeasurement[] = [];
    // Empty lines still need the base style's metrics so they occupy a line box
    const measurementUnits = line.length === 0 ? [{ text: "" }] : line;

    measurementUnits.forEach((unit, unitIndex) => {
      const { text, ...unitStyle } = unit;
      const combinedStyle: TextStyle = { ...style, ...unitStyle };
      setContextWithTextStyle(ctx, combinedStyle);
      const metrics = ctx.context.measureText(text);
      const size = getSizeFromTextMetrics(metrics);
      const { baselineShift } = getTextScriptVariant(combinedStyle);
      const isLineEnd =
        text !== "" && measurementUnits.slice(unitIndex + 1).every((next) => next.text === "");
      const trailingSpacing = isLineEnd ? getLetterSpacingInPixels(combinedStyle) : 0;
      const top = Math.max(0, size.top - baselineShift);
      const bottom = Math.max(0, size.bottom + baselineShift);
      lineSizes.push({
        ...size,
        baselineShift,
        bottom,
        height: top + bottom,
        lineAdvance: combinedStyle.fontSize,
        top,
        width: size.width - trailingSpacing,
      });
    });
    sizes.push(lineSizes);
  }

  return sizes;
}
