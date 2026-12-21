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
  const decimals = getCountingDecimals(text);
  if (typeof format === "function") {
    return format(decimals === null ? value : roundForFunction(value, decimals));
  }
  return formatNumber(value, format, decimals);
}

/** Returns how many decimal places a text object's number has while it counts, or null otherwise. */
export function getCountingDecimals(text: Text): number | null {
  return (text as Text & { [VALUE_DECIMALS]?: number })[VALUE_DECIMALS] ?? null;
}

function roundForFunction(value: number, decimals: number): number {
  return Number(value.toFixed(Math.min(decimals, 10)));
}
