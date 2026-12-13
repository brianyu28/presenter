import type pptxgen from "pptxgenjs";

import { Alignment } from "../../../types/Alignment";
import { FontStyle } from "../../../types/FontStyle";
import { FontWeight } from "../../../types/FontWeight";
import { TextStyle } from "../../../types/TextStyle";
import { getLetterSpacingInPixels } from "../../../utils/objects/text/getLetterSpacingInPixels";
import { TextLine } from "../../../utils/objects/text/getTextLines";
import { getTextScriptVariant } from "../../../utils/objects/text/getTextScriptVariant";
import { getListStartNumbers } from "./getListStartNumbers";
import { getPptxFillColor } from "./getPptxFillColor";
import { getPptxFontFace } from "./getPptxFontFace";
import { getPptxParagraph } from "./getPptxParagraph";
import { getPptxFontSizeFromPixels } from "./getUnitsFromPixels";
import { removeInvalidCharacters } from "./removeInvalidCharacters";

export interface PptxTextLine extends TextLine {
  /** Distance between lines as a multiple of the font's line height, or null for the default */
  readonly lineSpacing: number | null;
}

interface Args {
  readonly alignment: Alignment;
  readonly length: number | null;
  /** The text's lines, before any wrapping, which each become a PowerPoint paragraph */
  readonly lines: readonly PptxTextLine[];
  readonly opacity: number;
  readonly pixelsPerInch: number;
  readonly scale: number;
  readonly style: TextStyle;
}

export function getPptxText({
  alignment,
  length,
  lines,
  opacity,
  pixelsPerInch,
  scale,
  style,
}: Args): pptxgen.TextProps[] {
  const textProps: pptxgen.TextProps[] = [];
  const listStarts = getListStartNumbers(lines);
  let consumedLength = 0;

  lines.forEach((line, lineIndex) => {
    const paragraph = getPptxParagraph({
      isMarkerVisible: length === null || consumedLength < length,
      line,
      listStart: listStarts[lineIndex] ?? null,
      pixelsPerInch,
      scale,
    });

    // Include an empty unit for empty lines, so that they still take up space
    const lineUnits = line.units.length === 0 ? [{ text: "" }] : line.units;

    lineUnits.forEach(({ text, ...unitStyle }, unitIndex) => {
      const targetText =
        length === null ? text : text.slice(0, Math.max(0, length - consumedLength));
      consumedLength += text.length;

      const combinedStyle: TextStyle = { ...style, ...unitStyle };
      const { isSubscript, isSuperscript } = getTextScriptVariant(combinedStyle);
      const letterSpacing = getLetterSpacingInPixels(combinedStyle);

      textProps.push({
        text: removeInvalidCharacters((unitIndex === 0 ? paragraph.prefix : "") + targetText),
        options: {
          ...getPptxFillColor(combinedStyle.color, opacity),
          ...(line.lineSpacing === null ? {} : { lineSpacingMultiple: line.lineSpacing }),
          ...paragraph.options,
          align: alignment,
          bold: combinedStyle.fontWeight >= FontWeight.BOLD,
          breakLine: unitIndex === lineUnits.length - 1 && lineIndex < lines.length - 1,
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
