import type pptxgen from "pptxgenjs";

import { TextLine } from "../../../utils/objects/text/getTextLines";
import { getPptxFontSizeFromPixels } from "./getUnitsFromPixels";

/** The deepest indent level that PowerPoint supports */
const MAX_INDENT_LEVEL = 8;

/** An invisible bullet, since `pptxgenjs` can only indent paragraphs that have bullets */
const ZERO_WIDTH_SPACE = "\u200b";

interface Args {
  readonly line: TextLine;
  readonly isMarkerVisible: boolean;
  /** The number that the line's list starts from, if it's in a numbered list */
  readonly listStart: number | null;
  readonly pixelsPerInch: number;
  readonly scale: number;
}

interface PptxParagraph {
  readonly options: Pick<pptxgen.TextPropsOptions, "bullet" | "indentLevel" | "paraSpaceBefore">;
  /** Text to include before the paragraph, for markers that can't be PowerPoint bullets */
  readonly prefix: string;
}

/** Returns the PowerPoint options for a paragraph's indent, bullet, and spacing. */
export function getPptxParagraph({
  line: { indent, marker, markerIndent, spaceBefore },
  isMarkerVisible,
  listStart,
  pixelsPerInch,
  scale,
}: Args): PptxParagraph {
  const getPoints = (pixels: number) => scale * getPptxFontSizeFromPixels(pixels, pixelsPerInch);
  const spacing = spaceBefore > 0 ? { paraSpaceBefore: getPoints(spaceBefore) } : {};
  const markerText = isMarkerVisible ? (marker?.text ?? "") : "";

  if (indent <= 0) {
    return { options: spacing, prefix: markerText === "" ? "" : `${markerText} ` };
  }

  // `pptxgenjs` indents text by the space for its bullet, multiplied by one more than its level. Use
  // the level that puts the bullet closest to the marker, without moving the text itself.
  const markerSpace = indent - markerIndent;
  const level =
    marker === null || markerSpace <= 0
      ? 0
      : Math.min(MAX_INDENT_LEVEL, Math.max(0, Math.round(indent / markerSpace) - 1));
  const options = {
    ...spacing,
    ...(level > 0 ? { indentLevel: level } : {}),
  };
  const bulletIndent = getPoints(indent) / (level + 1);

  if (listStart !== null && markerText !== "") {
    return {
      options: {
        ...options,
        bullet: { indent: bulletIndent, numberStartAt: listStart, type: "number" },
      },
      prefix: "",
    };
  }

  const isBullet = markerText.length === 1;
  const character = isBullet ? markerText : ZERO_WIDTH_SPACE;
  return {
    options: {
      ...options,
      bullet: {
        characterCode: character.charCodeAt(0).toString(16).padStart(4, "0"),
        indent: bulletIndent,
      },
    },
    prefix: isBullet || markerText === "" ? "" : `${markerText} `,
  };
}
