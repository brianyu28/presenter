import type { NumberFormat } from "presenter";

/**
 * Text objects can show a number, their `value`, written with their `format`. These mirror how
 * Presenter.js writes it, since the editor runs apart from the presentation's copy of Presenter.js,
 * which can also be from before numbers were added.
 */

/** A text object's number, or null if it shows its text. */
export function getTextValue(props: Record<string, unknown>): number | null {
  const { value } = props;
  return typeof value === "number" ? value : null;
}

/** Whether an object is text that shows a number instead of its text. */
export function isNumberText(objectType: string, props: Record<string, unknown>): boolean {
  return objectType === "Text" && getTextValue(props) !== null;
}

/** Returns what a text object shows: its number, written with its format, or else its text. */
export function getShownText(props: Record<string, unknown>): unknown {
  const value = getTextValue(props);
  if (value === null) {
    return props["text"];
  }
  const format = props["format"] ?? null;
  if (typeof format === "function") {
    try {
      return (format as (value: number) => unknown)(value);
    } catch {
      return String(value);
    }
  }
  return formatValue(value, format as NumberFormat | null);
}

/** Writes a number with a format, as Presenter.js does when it isn't partway through counting. */
export function formatValue(value: number, format: NumberFormat | null): string {
  const { prefix = "", suffix = "", locale = "en-US", ...options } = format ?? {};
  const rounding: Intl.NumberFormatOptions = {};
  const isRounded =
    options.style !== "currency" &&
    options.notation !== "compact" &&
    options.minimumFractionDigits === undefined &&
    options.maximumFractionDigits === undefined &&
    options.minimumSignificantDigits === undefined &&
    options.maximumSignificantDigits === undefined;
  if (isRounded) {
    // Percentages are written as a hundred times the number, which has two fewer decimal places
    const shift = options.style === "percent" ? 2 : 0;
    rounding.maximumFractionDigits = Math.max(0, countDecimals(value) - shift);
  }
  try {
    return `${prefix}${new Intl.NumberFormat(locale, { ...options, ...rounding }).format(value)}${suffix}`;
  } catch {
    return `${prefix}${value}${suffix}`;
  }
}

function countDecimals(value: number): number {
  for (let decimals = 0; decimals < 10; decimals++) {
    const scale = 10 ** decimals;
    if (
      Math.abs(Math.round(value * scale) / scale - value) <=
      1e-9 * Math.max(1, Math.abs(value))
    ) {
      return decimals;
    }
  }
  return 10;
}

// Formats that can be chosen in the panel

/** The kinds of number formats that can be chosen, or "custom" for a function. */
export type FormatPreset = "number" | "percent" | "currency" | "compact" | "custom";

export const FORMAT_PRESETS: readonly { readonly preset: FormatPreset; readonly name: string }[] = [
  { preset: "number", name: "Number" },
  { preset: "percent", name: "Percent" },
  { preset: "currency", name: "Currency" },
  { preset: "compact", name: "Compact" },
];

export const DEFAULT_CURRENCY = "USD";

/** Which kind of format a text's format is. */
export function getFormatPreset(format: unknown): FormatPreset {
  if (typeof format === "function") {
    return "custom";
  }
  const { notation, style } = (format ?? {}) as NumberFormat;
  return style === "percent"
    ? "percent"
    : style === "currency"
      ? "currency"
      : notation === "compact"
        ? "compact"
        : "number";
}

/** Changes to a number format, where `undefined` removes an option. */
export interface FormatChanges {
  readonly preset?: Exclude<FormatPreset, "custom">;
  readonly currency?: string;
  readonly maximumFractionDigits?: number | undefined;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

/**
 * Returns a format with some changes, keeping any other options that it has, or null if nothing is
 * left in it.
 */
export function changeFormat(
  format: NumberFormat | null,
  changes: FormatChanges,
): NumberFormat | null {
  const result: Record<string, unknown> = { ...format };
  const { preset } = changes;
  if (preset !== undefined) {
    delete result["style"];
    delete result["currency"];
    if (result["notation"] === "compact") {
      delete result["notation"];
    }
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
  // The style comes first in code, like `{ style: "percent", maximumFractionDigits: 1 }`
  const ordered = Object.fromEntries(
    Object.entries(result).sort(([a], [b]) => getFormatKeyOrder(a) - getFormatKeyOrder(b)),
  );
  return Object.keys(ordered).length === 0 ? null : (ordered as NumberFormat);
}

const FORMAT_KEYS = ["style", "currency", "notation", "maximumFractionDigits", "prefix", "suffix"];

function getFormatKeyOrder(key: string): number {
  const index = FORMAT_KEYS.indexOf(key);
  return index === -1 ? FORMAT_KEYS.length : index;
}

/** Whether a format can be written as code, as an object of plain values. */
export function isPlainFormat(format: unknown): format is NumberFormat {
  return (
    typeof format === "object" &&
    format !== null &&
    !Array.isArray(format) &&
    Object.values(format).every((value) => ["string", "number", "boolean"].includes(typeof value))
  );
}
