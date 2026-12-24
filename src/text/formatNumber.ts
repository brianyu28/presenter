import { NumberFormat } from "../types/NumberFormat";
import { warnOnce } from "../utils/core/warnOnce";

const MAX_DECIMALS = 10;
/** Digits to read numbers with, few enough to leave out what arithmetic adds, like in 0.1 + 0.2. */
const SIGNIFICANT_DIGITS = 13;
/** The most decimal places written for a number that has an end, like 3.14159. */
const MAX_EXACT_DECIMALS = 6;
/** How many are written for one that doesn't, like the 0.333 for a third, as `Intl` does too. */
const ROUNDED_DECIMALS = 3;

/** Returns the number of decimal places a number has, up to 10. */
export function countDecimals(value: number): number {
  // Numbers too small to have any of those places are as good as zero
  if (!Number.isFinite(value) || Math.abs(value) < 0.5 * 10 ** -MAX_DECIMALS) {
    return 0;
  }
  // Like ["1.234", "-4"], for 0.0001234
  const [digits, exponent] = value.toExponential(SIGNIFICANT_DIGITS - 1).split("e");
  const fraction = digits!.split(".")[1]!.replace(/0+$/, "");
  return Math.min(MAX_DECIMALS, Math.max(0, fraction.length - Number(exponent)));
}

/** Returns how many decimal places a number is written with, unless its format says. */
export function getWrittenDecimals(value: number): number {
  const decimals = countDecimals(value);
  if (decimals <= MAX_EXACT_DECIMALS) {
    return decimals;
  }
  // Below 1, zeros after the point don't count, so that small numbers aren't written as 0
  const zeros = Math.max(0, -Math.floor(Math.log10(Math.abs(value))) - 1);
  return Math.min(decimals, zeros + ROUNDED_DECIMALS);
}

const formatters = new Map<string, Intl.NumberFormat>();

/**
 * Writes a number with a format. Unless the format says how to round, the number is rounded to
 * `decimals` places, or as `getWrittenDecimals` says, so that a number that's partway through counting from
 * one value to another doesn't show more places than either. Currencies and compact numbers round
 * as `Intl.NumberFormat` does.
 */
export function formatNumber(
  value: number,
  format: NumberFormat | null,
  decimals: number | null = null,
): string {
  const { prefix = "", suffix = "", locale = "en-US", ...options } = format ?? {};
  const rounding: Intl.NumberFormatOptions = {};
  if (isRoundedByDecimals(options)) {
    // Percentages are written as a hundred times the number, which has two fewer decimal places
    const isPercent = options.style === "percent";
    const places = Math.max(0, (decimals ?? getWrittenDecimals(value)) - (isPercent ? 2 : 0));
    const minimum = options.minimumFractionDigits;
    // With only a minimum, there are never more places than `Intl` would write
    rounding.maximumFractionDigits =
      minimum === undefined
        ? places
        : Math.max(minimum, Math.min(places, isPercent ? 0 : ROUNDED_DECIMALS));
  }
  return `${prefix}${getFormatter(locale, { ...options, ...rounding }).format(value)}${suffix}`;
}

function isRoundedByDecimals(options: Intl.NumberFormatOptions): boolean {
  return (
    options.style !== "currency" &&
    options.notation !== "compact" &&
    options.maximumFractionDigits === undefined &&
    options.minimumSignificantDigits === undefined &&
    options.maximumSignificantDigits === undefined
  );
}

function getFormatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = JSON.stringify([locale, options]);
  let formatter = formatters.get(key);
  if (formatter === undefined) {
    formatter = createFormatter(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

function createFormatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  // Numbers that round to zero, like -0.001, are written without a minus sign
  const signed = { signDisplay: "negative", ...options } as Intl.NumberFormatOptions;
  try {
    return new Intl.NumberFormat(locale, signed);
  } catch {
    // Older browsers don't know that option
  }
  try {
    return new Intl.NumberFormat(locale, options);
  } catch (error) {
    // Show the number plainly rather than losing it from the slide
    warnOnce(`A number format isn't valid, so it isn't used: ${String(error)}`);
    return new Intl.NumberFormat("en-US");
  }
}
