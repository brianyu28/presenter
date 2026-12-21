import { TextContent } from "./TextContent";

/**
 * How to write a number, as the options of `Intl.NumberFormat`, with text before and after it and
 * the locale to use, which defaults to "en-US" so that a presentation looks the same everywhere.
 *
 * For example, `{ style: "percent" }` writes 0.85 as "85%", `{ style: "currency", currency: "USD" }`
 * writes 12 as "$12.00", and `{ notation: "compact" }` writes 1200000 as "1.2M".
 */
export interface NumberFormat extends Intl.NumberFormatOptions {
  readonly prefix?: string;
  readonly suffix?: string;
  readonly locale?: string;
}

/**
 * How a text object writes its `value`: a number format, or a function that returns its text. While
 * a number counts, a function gets it rounded to as many decimal places as the numbers it's counting
 * between, or to at least two if both are from 0 to 1, for functions that write percentages.
 */
export type TextFormat = NumberFormat | ((value: number) => TextContent);
