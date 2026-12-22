import { Text } from "../../../../objects/Text";
import { Size } from "../../../../types/Size";
import { TextUnit } from "../../../../types/TextUnit";
import { getTextBoxStyle } from "../../../../utils/objects/text/getTextBoxStyle";
import { getTextContent } from "../../../../utils/objects/text/getTextContent";
import { getTextLines, TextLine } from "../../../../utils/objects/text/getTextLines";
import { getTextStyleFromText } from "../../../../utils/objects/text/getTextStyleFromText";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { getTextLayout } from "./getTextLayout";
import { getTextUnitMeasurements, TextUnitMeasurement } from "./getTextUnitMeasurements";
import { wrapTextUnits } from "./wrapTextUnits";

/** A line of text as it's drawn, after wrapping. */
export interface TextBlockLine extends TextLine {
  /** Distance from the top of the text block to the line's baseline. */
  readonly baseline: number;
  /** Which line of the text it was, before wrapping. */
  readonly lineIndex: number;
  readonly measurements: readonly TextUnitMeasurement[];
  /** Number of spaces left out where the line wrapped, which still count towards `length`. */
  readonly trailingSpaces: number;
  readonly width: number;
}

export interface TextBlock {
  readonly lines: readonly TextBlockLine[];
  readonly size: Size;
}

/**
 * Wraps and measures text, and determines where each of its lines goes. The block is the text inside
 * the box's padding, so it's as wide as the box less its padding when the box has a width.
 */
export function getTextBlock(text: Text, ctx: UnifiedCanvasContext): TextBlock {
  const style = getTextStyleFromText(text);
  const { paddingX } = getTextBoxStyle(text);
  // Objects from libraries created before `width` and `maxWidth` were introduced might omit them
  const getInnerWidth = (width: number | null | undefined) =>
    (width ?? null) === null ? null : width! - paddingX * 2;
  const width = getInnerWidth(text.width);
  const wrapWidth = width ?? getInnerWidth(text.maxWidth);

  const measure = (units: readonly TextUnit[]) =>
    getTextUnitMeasurements([units], style, ctx)[0] ?? [];
  const measureWidth = (units: readonly TextUnit[]) => getWidth(measure(units));

  const lines = getTextLines(getTextContent(text)).flatMap((line, lineIndex) =>
    wrapWidth === null
      ? [{ ...line, lineIndex, trailingSpaces: 0 }]
      : wrapTextUnits(line.units, wrapWidth - line.indent, measureWidth).map(
          (wrappedLine, index) => ({
            ...line,
            ...wrappedLine,
            lineIndex,
            marker: index === 0 ? line.marker : null,
            spaceBefore: index === 0 ? line.spaceBefore : 0,
          }),
        ),
  );

  const measurements = lines.map((line) => measure(line.units));
  const layout = getTextLayout(
    measurements,
    text.lineSpacing,
    lines.map((line) => line.spaceBefore),
  );
  const blockLines = lines.map((line, index): TextBlockLine => {
    const lineMeasurements = measurements[index] ?? [];
    return {
      ...line,
      baseline: layout.baselines[index] ?? 0,
      measurements: lineMeasurements,
      width: getWidth(lineMeasurements),
    };
  });

  return {
    lines: blockLines,
    size: Size({
      height: layout.size.height,
      width: width ?? Math.max(...blockLines.map((line) => line.indent + line.width), 0),
    }),
  };
}

function getWidth(measurements: readonly TextUnitMeasurement[]): number {
  return measurements.reduce((total, { width }) => total + width, 0);
}
