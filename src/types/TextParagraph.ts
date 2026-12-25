import { defined } from "../utils/core/defined";
import { TextUnit } from "./TextUnit";

/** A line or paragraph of a text object that can be indented, spaced apart, or have a bullet. */
export interface TextParagraph {
  readonly units: readonly (TextUnit | string)[];

  /** Pixels between the left edge of the text object and this paragraph. */
  readonly indent: number;

  /**
   * A bullet or number shown to the left of the paragraph's first line. It isn't part of the text's
   * `length`, and appears along with the paragraph's first character.
   */
  readonly marker: TextUnit | string | null;

  /** Pixels between the left edge of the text object and the marker. */
  readonly markerIndent: number;

  /** Extra pixels above the paragraph, unless it's the first one in the text object. */
  readonly spaceBefore: number;
}

export function TextParagraph(
  content: string | readonly (TextUnit | string)[],
  props: Partial<Omit<TextParagraph, "units">> = {},
): TextParagraph {
  return {
    indent: 0,
    marker: null,
    markerIndent: 0,
    spaceBefore: 0,
    ...defined(props),
    units: typeof content === "string" ? [content] : content,
  };
}
