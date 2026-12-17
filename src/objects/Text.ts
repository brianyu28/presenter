import { Alignment, DEFAULT_ALIGNMENT } from "../types/Alignment";
import { Anchor, DEFAULT_ANCHOR } from "../types/Anchor";
import { Animate, AnimationParams } from "../types/Animate";
import { ObjectType } from "../types/ObjectType";
import { SlideObject } from "../types/SlideObject";
import { TextContent } from "../types/TextContent";
import { DEFAULT_TEXT_STYLE, TextStyle } from "../types/TextStyle";

export interface Text extends SlideObject, TextStyle {
  readonly objectType: typeof ObjectType.TEXT;
  readonly alignment: Alignment;
  readonly anchor: Anchor;

  /**
   * The number of characters of the text to show.
   * If `null`, shows all text.
   */
  readonly length: number | null;

  readonly lineSpacing: number;

  /**
   * The number of paragraphs of the text to show, where each line of a string is a paragraph. A
   * paragraph that's partly shown, like the third one when this is `2.5`, fades in. If `null`, shows
   * all paragraphs.
   */
  readonly paragraphs: number | null;

  readonly text: TextContent;

  /**
   * Width of the text in pixels, beyond which lines wrap. The anchor and alignment are relative to
   * this width. If `null`, text doesn't wrap, and is as wide as its longest line.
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
    length: null,
    lineSpacing: 1,
    paragraphs: null,
    text,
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
