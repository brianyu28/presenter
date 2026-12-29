import { isLiveValue, LiveProps, LiveValue } from "../live/values/LiveValue";
import { Alignment, DEFAULT_ALIGNMENT } from "../types/Alignment";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Animate, AnimationParams } from "../types/Animate";
import { Color, DEFAULT_COLOR } from "../types/Color";
import { Easing } from "../types/Easing";
import { Fill } from "../types/Fill";
import { TextFormat } from "../types/NumberFormat";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { TextContent } from "../types/TextContent";
import { DEFAULT_TEXT_STYLE, TextStyle } from "../types/TextStyle";
import { DEFAULT_VERTICAL_ALIGNMENT, VerticalAlignment } from "../types/VerticalAlignment";
import { defined } from "../utils/core/defined";
import { retypeText } from "../utils/interpolate/textInterpolators";

/**
 * Text, in a box that's as big as the text unless `width` or `height` are set. The box is invisible
 * unless it has a `backgroundColor` or a `borderWidth`.
 *
 * A text object can show a number instead, as `value`, written with `format`. Animating `value`
 * counts from one number to the other. Animating `text` fades the old text out and the new text in,
 * unless the animation's `interpolators` include `retypeText` or `switchText`.
 */
export interface Text extends SlideObject, TextStyle {
  readonly objectType: typeof ObjectType.TEXT;

  /** Where each line goes, between the left and right sides of the box. */
  readonly alignment: Alignment;

  /** The point of the box that's at `x` and `y`. */
  readonly anchor: Anchor;

  /** The color that fills the box behind the text. */
  readonly backgroundColor: Fill;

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

  /** What the text object shows, unless it has a `value`. */
  readonly text: TextContent;

  /**
   * A number to show instead of `text`, written with `format`. When it animates, it counts from
   * one number to the other. If `null`, shows `text`.
   */
  readonly value: number | null;

  /**
   * How to write `value`: the options of `Intl.NumberFormat`, with an optional `prefix`, `suffix`
   * and `locale`, or a function that returns the text to show. If `null`, writes the number in
   * "en-US" with as many decimal places as it has, or 3 for numbers like a third. While a number counts, it's rounded to as many
   * decimal places as the numbers it's counting between, unless the format says how to round.
   */
  readonly format: TextFormat | null;

  /** Where the text goes, between the top and bottom of the box, when `height` is set. */
  readonly verticalAlignment: VerticalAlignment;

  /**
   * Width of the box in pixels. Lines wrap where they reach the box's padding. If `null`, the box is
   * as wide as its longest line, plus `paddingX` on each side, and text only wraps if there's a
   * `maxWidth`.
   */
  readonly width: number | null;

  /**
   * The widest that the box can be, in pixels, if `width` is `null`. Lines that would make it wider
   * wrap, and the box still fits the longest line that's left.
   */
  readonly maxWidth: number | null;

  readonly x: number;
  readonly y: number;
}

/**
 * Creates a text object that shows text, or a number, which is its `value`. For example,
 * `Text(0.85, { format: { style: "percent" } })` shows "85%".
 */
export function Text(
  text: TextContent | number | LiveValue<TextContent | number> = "",
  props: LiveProps<Omit<Text, "objectType" | "text">> | null = null,
): Text {
  const content = getContentProps(text);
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
    ...content,
    format: null,
    verticalAlignment: DEFAULT_VERTICAL_ALIGNMENT,
    width: null,
    maxWidth: null,
    x: 0,
    y: 0,
    ...DEFAULT_TEXT_STYLE,
    ...defined(props as Partial<Text> | null),
  });
}

/** Returns the `text` and `value` for what a text object is made with. */
function getContentProps(text: TextContent | number | LiveValue<TextContent | number>): {
  text: TextContent;
  value: number | null;
} {
  if (isLiveValue(text)) {
    // A live value can be a number or text, so each property takes the part that applies
    return {
      text: text.map((content) => (typeof content === "number" ? "" : content)) as never,
      value: text.map((content) => (typeof content === "number" ? content : null)) as never,
    };
  }
  return typeof text === "number" ? { text: "", value: text } : { text, value: null };
}

/**
 * Changes text by erasing it back to where the old and new text start to differ, then typing the
 * rest of the new text, at a constant speed.
 */
Text.retype = (
  text: Text,
  content: TextContent | number,
  animationParams: AnimationParams<Text> | number = {},
) => {
  const params =
    typeof animationParams === "number" ? { duration: animationParams } : animationParams;
  const props = typeof content === "number" ? { value: content } : { text: content, value: null };
  return Animate(text, props, {
    easing: Easing.LINEAR,
    ...defined(params),
    interpolators: [retypeText, ...(params.interpolators ?? [])],
  });
};

/** Types text at a constant speed, from its current length until all of it is shown. */
Text.writeOn = (text: Text, animationParams: AnimationParams<Text> = {}) =>
  Animate(text, { length: null }, { easing: Easing.LINEAR, ...animationParams });
