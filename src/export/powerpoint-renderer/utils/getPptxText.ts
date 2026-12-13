import type pptxgen from "pptxgenjs";

import { Alignment } from "../../../types/Alignment";
import { FontStyle } from "../../../types/FontStyle";
import { FontWeight } from "../../../types/FontWeight";
import { TextStyle } from "../../../types/TextStyle";
import { TextUnit } from "../../../types/TextUnit";
import { getLetterSpacingInPixels } from "../../../utils/objects/text/getLetterSpacingInPixels";
import { getTextScriptVariant } from "../../../utils/objects/text/getTextScriptVariant";
import { getPptxFillColor } from "./getPptxFillColor";
import { getPptxFontFace } from "./getPptxFontFace";
import { getPptxFontSizeFromPixels } from "./getUnitsFromPixels";
import { removeInvalidCharacters } from "./removeInvalidCharacters";

interface Args {
  readonly alignment: Alignment;
  readonly length: number | null;
  /** Distance between lines as a multiple of the font's line height, or null for the default */
  readonly lineSpacing: number | null;
  readonly opacity: number;
  readonly pixelsPerInch: number;
  readonly scale: number;
  readonly style: TextStyle;
  readonly textUnits: readonly TextUnit[][];
}

export function getPptxText({
  alignment,
  length,
  lineSpacing,
  opacity,
  pixelsPerInch,
  scale,
  style,
  textUnits,
}: Args): pptxgen.TextProps[] {
  const textProps: pptxgen.TextProps[] = [];
  let consumedLength = 0;

  textUnits.forEach((line, lineIndex) => {
    // Include an empty unit for empty lines, so that they still take up space
    const lineUnits = line.length === 0 ? [{ text: "" }] : line;

    lineUnits.forEach(({ text, ...unitStyle }, unitIndex) => {
      const targetText =
        length === null ? text : text.slice(0, Math.max(0, length - consumedLength));
      consumedLength += text.length;

      const combinedStyle: TextStyle = { ...style, ...unitStyle };
      const { isSubscript, isSuperscript } = getTextScriptVariant(combinedStyle);
      const letterSpacing = getLetterSpacingInPixels(combinedStyle);

      textProps.push({
        text: removeInvalidCharacters(targetText),
        options: {
          ...getPptxFillColor(combinedStyle.color, opacity),
          ...(lineSpacing === null ? {} : { lineSpacingMultiple: lineSpacing }),
          align: alignment,
          bold: combinedStyle.fontWeight >= FontWeight.BOLD,
          breakLine: unitIndex === lineUnits.length - 1 && lineIndex < textUnits.length - 1,
          charSpacing: scale * getPptxFontSizeFromPixels(letterSpacing, pixelsPerInch),
          fontFace: getPptxFontFace(combinedStyle.fontFamily),
          // PowerPoint makes subscripts and superscripts smaller itself
          fontSize: scale * getPptxFontSizeFromPixels(combinedStyle.fontSize, pixelsPerInch),
          italic:
            combinedStyle.fontStyle === FontStyle.ITALIC ||
            combinedStyle.fontStyle === FontStyle.OBLIQUE,
          subscript: isSubscript,
          superscript: isSuperscript,
        },
      });
    });
  });

  return textProps;
}
