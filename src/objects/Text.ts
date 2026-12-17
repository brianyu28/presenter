import { Alignment, DEFAULT_ALIGNMENT } from "../types/Alignment";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Animate, AnimationParams } from "../types/Animate";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { TextContent } from "../types/TextContent";
import { DEFAULT_TEXT_STYLE, TextStyle } from "../types/TextStyle";
import { DEFAULT_VERTICAL_ALIGNMENT, VerticalAlignment } from "../types/VerticalAlignment";

/**
 * Text, in a box that's as big as the text unless `width` or `height` are set. The box is invisible
 * unless it has a `backgroundColor` or a `borderWidth`.
 */
export interface Text extends SlideObject, TextStyle {
  readonly objectType: typeof ObjectType.TEXT;

  /** Where each line goes, between the left and right sides of the box. */
  readonly alignment: Alignment;

  /** The point of the box that's at `x` and `y`. */
  readonly anchor: Anchor;

  /** The color that fills the box behind the text. */
  readonly backgroundColor: Color;

  /** The color of the line around the box. */
  readonly borderColor: Color;

  /** Width of the line around the box, in pixels, which is centered on the box's edge. */
  readonly borderWidth: number;

  readonly cornerRadius: number;

  /**
   * Height of the box in pixels. If `null`, the box is as tall as the text, plus `paddingY` above
   * and below it.
   */
  readonly height: number | null;

  /**
   * The number of characters of the text to show.
   * If `null`, shows all text.
   */
  readonly length: number | null;

  readonly lineSpacing: number;

  /** Pixels of space between the left and right sides of the box and the text. */
  readonly paddingX: number;

  /** Pixels of space between the top and bottom of the box and the text. */
  readonly paddingY: number;

  /**
   * The number of paragraphs of the text to show, where each line of a string is a paragraph. A
   * paragraph that's partly shown, like the third one when this is `2.5`, fades in. If `null`, shows
   * all paragraphs.
   */
  readonly paragraphs: number | null;

  readonly text: TextContent;

  /** Where the text goes, between the top and bottom of the box, when `height` is set. */
  readonly verticalAlignment: VerticalAlignment;

  /**
   * Width of the box in pixels. Lines wrap where they reach the box's padding. If `null`, text
   * doesn't wrap, and the box is as wide as its longest line, plus `paddingX` on each side.
   */
  readonly width: number | null;

  readonly x: number;
  readonly y: number;
}

export function Text(
  text: TextContent = "",
  props: Partial<Omit<Text, "objectType" | "text">> | null = null,
): Text {
  return SlideObject({
    objectType: ObjectType.TEXT,
    alignment: DEFAULT_ALIGNMENT,
    anchor: DEFAULT_ANCHOR,
    backgroundColor: Color.TRANSPARENT,
    borderColor: DEFAULT_COLOR,
    borderWidth: 0,
    cornerRadius: 0,
    height: null,
    length: null,
    lineSpacing: 1,
    paddingX: 0,
    paddingY: 0,
    paragraphs: null,
    text,
    verticalAlignment: DEFAULT_VERTICAL_ALIGNMENT,
    width: null,
    x: 0,
    y: 0,
    ...DEFAULT_TEXT_STYLE,
    ...props,
  });
}

/** Animates text from its current length until all of it is shown. */
Text.writeOn = (text: Text, animationParams: AnimationParams<Text> = {}) =>
  Animate(
    text,
    {
      length: null,
    },
    animationParams,
  );
