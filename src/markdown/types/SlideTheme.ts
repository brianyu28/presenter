import { TableProps } from "../../objects/Table";
import { Text } from "../../objects/Text";
import { Anchor } from "../../types/Anchor";
import { Color } from "../../types/Color";
import { Size } from "../../types/Size";
import { Slide } from "../../types/Slide";
import { UnitSlideAnimation } from "../../types/SlideAnimation";
import { SlideObject } from "../../types/SlideObject";
import { TextParagraph } from "../../types/TextParagraph";
import { PartialMarkdownTheme } from "./MarkdownTheme";

/** How the slides of a Markdown file look. */
export interface SlideTheme {
  /** The size of the presentation, which is 3840 by 2160 unless it says otherwise. */
  readonly size?: Size;
  /** Options for body text, as for `Markdown()`. Tables and equations match it. */
  readonly text?: MarkdownTextOptions;
  /** Options for the titles of built-in layouts. */
  readonly title?: MarkdownTextOptions;
  /** Styles for headings, lists, quotes, and so on. */
  readonly markdown?: PartialMarkdownTheme;
  readonly table?: Partial<TableProps>;
  /** Makes code, like a function of your own that gives `Code` from "presenter-code" a font. */
  readonly Code?: MarkdownCodeFactory;
  /** Layouts by name. One named like a built-in layout, such as `default`, replaces it. */
  readonly layouts?: Readonly<Record<string, MarkdownLayout>>;
}

/** Makes part of a slide from what's written in Markdown, which adds its notes and builds to it. */
export type MarkdownLayout = (props: MarkdownLayoutProps) => MarkdownLayoutSlide;

export interface MarkdownLayoutProps {
  /** The slide's first `#` heading, to show with `Text()`, or `null` if it doesn't have one. */
  readonly title: TextParagraph[] | null;
  /** What's in each region that the slide has. There's always a `main`, even if it's empty. */
  readonly regions: MarkdownRegions;
  /** The slide's options, including any that Presenter.js doesn't know. */
  readonly options: Readonly<Record<string, string>>;
  readonly theme: SlideTheme;
  readonly size: Size;
}

/** A slide whose objects can include nothing, for parts that a slide might not have. */
export interface MarkdownLayoutSlide extends Omit<Partial<Slide>, "objects"> {
  readonly objects: readonly (SlideObject | null | undefined)[];
}

export interface MarkdownRegions {
  readonly main: MarkdownRegion;
  readonly [name: string]: MarkdownRegion;
}

/** Makes the object for a region, given its place and how wide it is. */
export type MarkdownRegion = (props: MarkdownRegionProps) => SlideObject;

export interface MarkdownRegionProps extends MarkdownTextOptions {
  readonly x?: number;
  readonly y?: number;
  readonly anchor?: Anchor;
  /** How wide the region is, which its text wraps to fit. */
  readonly width: number;
  /** The tallest that images can be. They're otherwise as wide as the region. */
  readonly imageHeight?: number;
}

/** Options for text, other than what it says and where it goes. */
export type MarkdownTextOptions = Partial<
  Omit<
    Text,
    | "objectType"
    | "anchor"
    | "description"
    | "format"
    | "height"
    | "key"
    | "length"
    | "maxWidth"
    | "opacity"
    | "paragraphs"
    | "text"
    | "value"
    | "width"
    | "x"
    | "y"
  >
>;

/** `Code` from "presenter-code", as far as Markdown slides use it. */
export type MarkdownCodeFactory = (
  source: string | MarkdownStyledLines,
  props: {
    readonly fit: readonly (string | MarkdownStyledLines)[];
    readonly fontSize: number;
    readonly grow: boolean;
    readonly opacity: number;
  },
) => {
  readonly group: SlideObject;
  to(code: string | MarkdownStyledLines): UnitSlideAnimation[];
};

export type MarkdownStyledLines = readonly (readonly {
  readonly char: string;
  readonly color: Color;
}[])[];

/**
 * Defines how Markdown slides look. Name its file in `presenter({ markdown: { theme } })`, or in
 * the `theme` option at the start of a Markdown file.
 */
export function defineSlideTheme(theme: SlideTheme): SlideTheme {
  return theme;
}
