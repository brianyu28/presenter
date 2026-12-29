import { FontStyle } from "../../types/FontStyle";
import { FontWeight } from "../../types/FontWeight";
import { TextStyle } from "../../types/TextStyle";

export interface MarkdownTextStyle extends Partial<TextStyle> {
  /** Size relative to the surrounding text, e.g. 2 for text that's twice as large. */
  readonly scale?: number;
}

export interface MarkdownBlockStyle extends MarkdownTextStyle {
  /** Extra space above, as a multiple of the text object's font size. */
  readonly spaceBefore?: number;
}

export interface MarkdownTheme {
  readonly h1: MarkdownBlockStyle;
  readonly h2: MarkdownBlockStyle;
  readonly h3: MarkdownBlockStyle;
  readonly h4: MarkdownBlockStyle;
  readonly h5: MarkdownBlockStyle;
  readonly h6: MarkdownBlockStyle;
  readonly paragraph: MarkdownBlockStyle;
  readonly codeBlock: MarkdownBlockStyle;

  readonly quote: MarkdownTextStyle & {
    /** Space to the left, as a multiple of the text object's font size. */
    readonly indent?: number;
  };

  readonly list: MarkdownTextStyle & {
    /** The bullet for each level of nested lists. Deeper levels use the last one. */
    readonly bullets?: readonly string[];
    /**
     * Space for bullets and numbers, as a multiple of the text object's font size. Lists with longer
     * numbers use more space if they need it.
     */
    readonly indent?: number;
    /** Extra space between items, as a multiple of the text object's font size. */
    readonly spaceBefore?: number;
  };
  /** The style of bullets and numbers. */
  readonly marker: MarkdownTextStyle;

  readonly strong: MarkdownTextStyle;
  readonly emphasis: MarkdownTextStyle;
  readonly code: MarkdownTextStyle;
  readonly link: MarkdownTextStyle;
  readonly strikethrough: MarkdownTextStyle;
}

/** Theme values to use instead of the defaults. Anything that isn't included keeps its default. */
export type PartialMarkdownTheme = Partial<MarkdownTheme>;

export const DEFAULT_MARKDOWN_THEME: MarkdownTheme = {
  h1: { fontWeight: FontWeight.BOLD, scale: 2, spaceBefore: 0.75 },
  h2: { fontWeight: FontWeight.BOLD, scale: 1.5, spaceBefore: 0.75 },
  h3: { fontWeight: FontWeight.BOLD, scale: 1.25, spaceBefore: 0.75 },
  h4: { fontWeight: FontWeight.BOLD, spaceBefore: 0.75 },
  h5: { fontWeight: FontWeight.BOLD, spaceBefore: 0.75 },
  h6: { fontWeight: FontWeight.BOLD, spaceBefore: 0.75 },
  paragraph: { spaceBefore: 0.5 },
  codeBlock: { fontFamily: "monospace", scale: 0.85, spaceBefore: 0.5 },
  quote: { fontStyle: FontStyle.ITALIC, indent: 1 },
  list: { bullets: ["•", "◦", "▪"], indent: 1.25, spaceBefore: 0.25 },
  marker: {},
  strong: { fontWeight: FontWeight.BOLD },
  emphasis: { fontStyle: FontStyle.ITALIC },
  code: { fontFamily: "monospace", scale: 0.9 },
  link: {},
  strikethrough: { strikethrough: true },
};

/** Combines a theme with the defaults, so that each element's style only needs what's different. */
export function getMarkdownTheme(theme: PartialMarkdownTheme = {}): MarkdownTheme {
  const elements = Object.keys(DEFAULT_MARKDOWN_THEME) as (keyof MarkdownTheme)[];
  return Object.fromEntries(
    elements.map((element) => [element, { ...DEFAULT_MARKDOWN_THEME[element], ...theme[element] }]),
  ) as unknown as MarkdownTheme;
}
