import type pptxgen from "pptxgenjs";

import { Text } from "../../../objects/Text";
import { getLetterSpacingInPixels } from "../../../text/getLetterSpacingInPixels";
import { getParagraphOpacity } from "../../../text/getParagraphOpacity";
import { TextLine } from "../../../text/getTextLines";
import { getTextScriptVariant } from "../../../text/getTextScriptVariant";
import { WrappedLine } from "../../../text/wrapTextUnits";
import { Alignment } from "../../../types/Alignment";
import { FontStyle } from "../../../types/FontStyle";
import { FontWeight } from "../../../types/FontWeight";
import { TextStyle } from "../../../types/TextStyle";
import { PowerPointObjectRendererArgs } from "../types/PowerPointObjectRenderer";
import { getListStartNumbers } from "./getListStartNumbers";
import { getPptxFillColor } from "./getPptxFillColor";
import { getPptxFontFace } from "./getPptxFontFace";
import { getPptxParagraph } from "./getPptxParagraph";
import { getPptxFontSizeFromPixels } from "./getUnitsFromPixels";
import { removeInvalidCharacters } from "./removeInvalidCharacters";

export interface PptxTextLine extends TextLine {
  /** Distance between lines as a multiple of the font's line height, or null for the default */
  readonly lineSpacing: number | null;
  /** The line's text, split where PowerPoint should start a new line within the paragraph */
  readonly rows: readonly WrappedLine[];
}

interface Args {
  readonly alignment: Alignment;
  readonly getHyperlink: PowerPointObjectRendererArgs<Text>["getHyperlink"];
  readonly length: number | null;
  /** The text's lines, which each become a PowerPoint paragraph, however many rows they have */
  readonly lines: readonly PptxTextLine[];
  readonly opacity: number;
  /** The number of paragraphs to show, or null to show all of them */
  readonly paragraphs: number | null;
  readonly pixelsPerInch: number;
  readonly scale: number;
  readonly style: TextStyle;
}

export function getPptxText({
  alignment,
  getHyperlink,
  length,
  lines,
  opacity,
  paragraphs,
  pixelsPerInch,
  scale,
  style,
}: Args): pptxgen.TextProps[] {
  const textProps: pptxgen.TextProps[] = [];
  const listStarts = getListStartNumbers(lines);
  let consumedLength = 0;

  lines.forEach((line, lineIndex) => {
    // Paragraphs that aren't shown are left empty, so that the others stay in the same place
    const lineOpacity = opacity * getParagraphOpacity(paragraphs, line.paragraph);
    const isShown = lineOpacity > 0;
    const paragraph = getPptxParagraph({
      isMarkerVisible: isShown && (length === null || consumedLength < length),
      line,
      listStart: listStarts[lineIndex] ?? null,
      pixelsPerInch,
      scale,
    });

    // Include an empty unit for empty lines, so that they still take up space
    const lineUnits =
      line.units.length === 0
        ? [{ text: "", isRowStart: false, link: null, trailingSpaces: 0 }]
        : line.rows.flatMap(({ trailingSpaces, units }, rowIndex) =>
            units.map((unit, index) => ({
              ...unit,
              isRowStart: rowIndex > 0 && index === 0,
              trailingSpaces: index === units.length - 1 ? trailingSpaces : 0,
            })),
          );

    lineUnits.forEach(({ text, isRowStart, link, trailingSpaces, ...unitStyle }, unitIndex) => {
      const targetText = !isShown
        ? ""
        : length === null
          ? text
          : text.slice(0, Math.max(0, length - consumedLength));
      consumedLength += text.length + trailingSpaces;

      const combinedStyle: TextStyle = { ...style, ...unitStyle };
      const { isSubscript, isSuperscript } = getTextScriptVariant(combinedStyle);
      const hyperlink = getHyperlink(link);
      const letterSpacing = getLetterSpacingInPixels(combinedStyle);

      textProps.push({
        text: removeInvalidCharacters((unitIndex === 0 ? paragraph.prefix : "") + targetText),
        options: {
          ...getPptxFillColor(combinedStyle.color, lineOpacity),
          ...(line.lineSpacing === null ? {} : { lineSpacingMultiple: line.lineSpacing }),
          ...paragraph.options,
          align: alignment,
          bold: combinedStyle.fontWeight >= FontWeight.BOLD,
          breakLine: unitIndex === lineUnits.length - 1 && lineIndex < lines.length - 1,
          charSpacing: scale * getPptxFontSizeFromPixels(letterSpacing, pixelsPerInch),
          fontFace: getPptxFontFace(combinedStyle.fontFamily),
          // PowerPoint makes subscripts and superscripts smaller itself
          fontSize: scale * getPptxFontSizeFromPixels(combinedStyle.fontSize, pixelsPerInch),
          ...(hyperlink === undefined ? {} : { hyperlink }),
          italic:
            combinedStyle.fontStyle === FontStyle.ITALIC ||
            combinedStyle.fontStyle === FontStyle.OBLIQUE,
          softBreakBefore: isRowStart,
          ...(combinedStyle.strikethrough ? { strike: "sngStrike" } : {}),
          subscript: isSubscript,
          superscript: isSuperscript,
          // Without this, `pptxgenjs` underlines links
          underline: { style: combinedStyle.underline ? "sng" : "none" },
        },
      });
    });
  });

  return textProps;
}
