import { Text } from "../objects/Text";
import { Animate } from "../types/Animate";
import { SlideObject } from "../types/SlideObject";
import { interpolate } from "../utils/interpolate/interpolate";
import { getWrittenDecimals } from "./formatNumber";
import { getCountingDecimals, getTextContent, VALUE_DECIMALS } from "./getTextContent";
import { getTextContentLength } from "./getTextContentLength";
import { getTextParagraphCount } from "./getTextLines";
import { crossfadeTextContent, isSameTextContent } from "./textContentChanges";

/**
 * Returns the state of a text object partway through an animation. Numbers in `value` count, and
 * other changes to what the text shows fade from the old text to the new, unless the animation has
 * its own interpolator for text.
 */
export function animateText(
  object: Text,
  props: Partial<Text>,
  proportion: number,
  interpolators: Animate<SlideObject>["interpolators"],
): Text {
  if (proportion === 0) {
    return object;
  }
  const target: Text = { ...object, ...props };
  if (proportion === 1) {
    // Finished counting, so the number is rounded as usual again
    if (!("value" in props) || !(VALUE_DECIMALS in target)) {
      return target;
    }
    const settled = { ...target } as Text & { [VALUE_DECIMALS]?: number };
    delete settled[VALUE_DECIMALS];
    return settled;
  }

  const fromContent = getTextContent(object);
  const toContent = getTextContent(target);

  // A length or paragraph count of `null` shows all of the text, so animate as if it's the total
  const isLength = "length" in props;
  const isParagraphs = "paragraphs" in props;
  const from: Text = {
    ...object,
    ...(isLength && { length: object.length ?? getTextContentLength(fromContent) }),
    ...(isParagraphs && { paragraphs: object.paragraphs ?? getTextParagraphCount(fromContent) }),
  };
  // What the text shows changes below, and the rest blends
  const blendedProps: Partial<Text> = { ...props };
  delete (blendedProps as { text?: unknown }).text;
  delete (blendedProps as { value?: unknown }).value;
  delete (blendedProps as { format?: unknown }).format;
  const to: Partial<Text> = {
    ...blendedProps,
    ...(isLength && { length: props.length ?? getTextContentLength(toContent) }),
    ...(isParagraphs && { paragraphs: props.paragraphs ?? getTextParagraphCount(toContent) }),
  };
  const state = interpolate<Text>(from, to, proportion, interpolators);
  if (!("text" in props || "value" in props || "format" in props)) {
    return state;
  }

  const textInterpolator = interpolators?.find(
    (interpolator) =>
      interpolator.check(fromContent, "text") && interpolator.check(toContent, "text"),
  );
  const isCounting =
    textInterpolator === undefined &&
    typeof object.value === "number" &&
    typeof target.value === "number";
  if (isCounting) {
    // Partway through, the number has as many decimal places as the numbers it's counting between.
    // One that was already counting is counting between numbers with as many as it has.
    const fromDecimals = getCountingDecimals(object) ?? getWrittenDecimals(object.value!);
    const decimals = Math.max(
      fromDecimals,
      getWrittenDecimals(target.value!),
      isPartialFraction(object.value!, target.value!, target.format) ? 2 : 0,
    );
    return {
      ...state,
      text: target.text,
      value: object.value! + (target.value! - object.value!) * proportion,
      format: target.format,
      [VALUE_DECIMALS]: decimals,
    } as Text;
  }
  if (isSameTextContent(fromContent, toContent)) {
    return { ...state, text: target.text, value: target.value, format: target.format };
  }
  const content =
    textInterpolator !== undefined
      ? (textInterpolator.interpolate(fromContent, toContent, proportion, "text") as Text["text"])
      : crossfadeTextContent(fromContent, toContent, proportion, state.color);
  return { ...state, text: content, value: null, format: target.format };
}

/**
 * Whether a function that's writing a number could be writing it as a percentage, which would jump
 * if the number was rounded like 0.5 is. Numbers from 0 to 1 could also be counts, if both are whole.
 */
function isPartialFraction(from: number, to: number, format: Text["format"]): boolean {
  const isFraction = (value: number) => value >= 0 && value <= 1;
  const areWhole = Number.isInteger(from) && Number.isInteger(to);
  return typeof format === "function" && isFraction(from) && isFraction(to) && !areWhole;
}
