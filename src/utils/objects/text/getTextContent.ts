import { Text } from "../../../objects/Text";
import { TextContent } from "../../../types/TextContent";
import { formatNumber } from "./formatNumber";

/**
 * Where the state of a text object whose `value` is counting keeps how many decimal places the
 * numbers it's counting between have, so the number partway through is rounded to match.
 */
export const VALUE_DECIMALS = Symbol("presenter.valueDecimals");

/** Returns what a text object shows: its `value`, written with its `format`, or else its `text`. */
export function getTextContent(text: Text): TextContent {
  // Objects from libraries created before `value` was introduced might omit it
  const value = text.value ?? null;
  if (value === null) {
    return text.text;
  }
  const format = text.format ?? null;
  if (typeof format === "function") {
    return format(value);
  }
  const decimals = (text as Text & { [VALUE_DECIMALS]?: number })[VALUE_DECIMALS] ?? null;
  return formatNumber(value, format, decimals);
}
