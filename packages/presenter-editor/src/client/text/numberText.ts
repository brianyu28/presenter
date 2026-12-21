import type { NumberFormat } from "presenter";

import { shiftDecimal } from "../values";

/** A text object's number, or null if it shows its text. */
export function getTextValue(props: Record<string, unknown>): number | null {
  const { value } = props;
  return typeof value === "number" ? value : null;
}

/** Whether an object is text that shows a number instead of its text. */
export function isNumberText(objectType: string, props: Record<string, unknown>): boolean {
  return objectType === "Text" && getTextValue(props) !== null;
}

// Formats that can be chosen in the panel

/** The kinds of number formats that can be chosen. */
export type FormatPreset = "number" | "percent" | "currency" | "compact";

export const FORMAT_PRESETS: readonly { readonly preset: FormatPreset; readonly name: string }[] = [
  { preset: "number", name: "Number" },
  { preset: "percent", name: "Percent" },
  { preset: "currency", name: "Currency" },
  { preset: "compact", name: "Compact" },
];

export const DEFAULT_CURRENCY = "USD";

/** Returns which kind of format a text's format is, or a name for one that can't be chosen. */
export function getFormatPreset(format: unknown): FormatPreset | { readonly name: string } {
  if (typeof format === "function") {
    return { name: "Custom" };
  }
  const { notation, style, unit } = (format ?? {}) as NumberFormat;
  if (style === "percent" || style === "currency") {
    return style;
  }
  if (style === "unit") {
    return { name: unit === undefined ? "Unit" : `Unit (${unit})` };
  }
  if (notation === "scientific" || notation === "engineering") {
    return { name: notation === "scientific" ? "Scientific" : "Engineering" };
  }
  return notation === "compact" ? "compact" : "number";
}

/** Whether a format writes numbers as percentages, like 0.85 as 85%. */
export function isPercentFormat(format: unknown): boolean {
  return getFormatPreset(format) === "percent";
}

/**
 * Numbers with a percent format are shown and typed as percentages, so 85 is 0.85 in the code.
 * These convert between the two.
 */
export function getTypedValue(value: number, format: unknown): number {
  return isPercentFormat(format) ? shiftDecimal(value, 2) : value;
}
export function getValueFromTyped(typed: number, format: unknown): number {
  return isPercentFormat(format) ? shiftDecimal(typed, -2) : typed;
}

/** Changes to a number format, where `undefined` removes an option. */
export interface FormatChanges {
  readonly preset?: FormatPreset;
  readonly currency?: string;
  readonly maximumFractionDigits?: number | undefined;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

/** Options that say what kind of format it is, which choosing another kind takes out. */
const PRESET_OPTIONS = ["style", "currency", "unit", "unitDisplay", "notation"] as const;

/**
 * Returns a format with some changes, keeping any other options that it has, or null if nothing is
 * left in it.
 */
export function changeFormat(
  format: NumberFormat | null,
  changes: FormatChanges,
): NumberFormat | null {
  const result: Record<string, unknown> = { ...format };
  const { maximumFractionDigits, preset } = changes;
  if (preset !== undefined) {
    PRESET_OPTIONS.forEach((option) => delete result[option]);
    if (preset === "percent") {
      result["style"] = "percent";
    } else if (preset === "currency") {
      result["style"] = "currency";
      result["currency"] = format?.currency ?? DEFAULT_CURRENCY;
    } else if (preset === "compact") {
      result["notation"] = "compact";
    }
  }
  for (const key of ["currency", "maximumFractionDigits", "prefix", "suffix"] as const) {
    if (key in changes) {
      const value = changes[key];
      if (value === undefined || value === "") {
        delete result[key];
      } else {
        result[key] = value;
      }
    }
  }
  if (maximumFractionDigits !== undefined) {
    // The least can't be more than the most, and significant digits would be used instead of either
    if (Number(result["minimumFractionDigits"]) > maximumFractionDigits) {
      result["minimumFractionDigits"] = maximumFractionDigits;
    }
    delete result["minimumSignificantDigits"];
    delete result["maximumSignificantDigits"];
  }
  return Object.keys(result).length === 0 ? null : (result as NumberFormat);
}

/** What some options are when they're left out. */
const DEFAULT_OPTIONS: Readonly<Record<string, unknown>> = {
  style: "decimal",
  notation: "standard",
  prefix: "",
  suffix: "",
};

/** Returns a format without options that are what they'd be if they were left out. */
export function simplifyFormat(format: unknown): unknown {
  if (!isPlainFormat(format)) {
    return format ?? null;
  }
  const options = Object.entries(format).filter(
    ([key, value]) => value !== undefined && value !== DEFAULT_OPTIONS[key],
  );
  return options.length === 0 ? null : Object.fromEntries(options);
}

/** Whether a format can be written as code, as an object of plain values. */
export function isPlainFormat(format: unknown): format is NumberFormat {
  return (
    typeof format === "object" &&
    format !== null &&
    !Array.isArray(format) &&
    Object.values(format).every((value) =>
      ["string", "number", "boolean", "undefined"].includes(typeof value),
    )
  );
}

/** Returns how much dragging changes a number by, so that it's about as precise as the number is. */
export function getNumberStep(value: number): number {
  const magnitude = value === 0 ? 0 : Math.floor(Math.log10(Math.abs(value)));
  // Tiny numbers have no decimal places as text, like 1e-7
  const decimals = /\.(\d+)$/.exec(String(value))?.[1]?.length ?? Math.max(0, -magnitude);
  const places =
    decimals > 0 ? Math.max(-decimals, Math.min(0, magnitude - 2)) : Math.max(0, magnitude - 3);
  return 10 ** places;
}
