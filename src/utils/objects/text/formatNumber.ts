import { NumberFormat } from "../../../types/NumberFormat";

const MAX_DECIMALS = 10;

/** Returns the number of decimal places a number has, up to 10. */
export function countDecimals(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  for (let decimals = 0; decimals < MAX_DECIMALS; decimals++) {
    const scale = 10 ** decimals;
    if (
      Math.abs(Math.round(value * scale) / scale - value) <=
      1e-9 * Math.max(1, Math.abs(value))
    ) {
      return decimals;
    }
  }
  return MAX_DECIMALS;
}

const formatters = new Map<string, Intl.NumberFormat>();

/**
 * Writes a number with a format. Unless the format says how to round, the number is rounded to
 * `decimals` places, or to as many as it has, so that a number that's partway through counting from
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
    const shift = options.style === "percent" ? 2 : 0;
    rounding.maximumFractionDigits = Math.max(0, (decimals ?? countDecimals(value)) - shift);
  }
  return `${prefix}${getFormatter(locale, { ...options, ...rounding }).format(value)}${suffix}`;
}

function isRoundedByDecimals(options: Intl.NumberFormatOptions): boolean {
  return (
    options.style !== "currency" &&
    options.notation !== "compact" &&
    options.minimumFractionDigits === undefined &&
    options.maximumFractionDigits === undefined &&
    options.minimumSignificantDigits === undefined &&
    options.maximumSignificantDigits === undefined
  );
}

function getFormatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = JSON.stringify([locale, options]);
  let formatter = formatters.get(key);
  if (formatter === undefined) {
    // Numbers that round to zero, like -0.001, are written without a minus sign
    const signed = { signDisplay: "negative", ...options } as Intl.NumberFormatOptions;
    try {
      formatter = new Intl.NumberFormat(locale, signed);
    } catch {
      formatter = new Intl.NumberFormat(locale, options);
    }
    formatters.set(key, formatter);
  }
  return formatter;
}
