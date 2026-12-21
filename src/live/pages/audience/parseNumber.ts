/** How a language writes numbers. */
export interface NumberFormat {
  readonly decimal: string;
  /** What goes between groups of digits, like the comma in "1,000". */
  readonly grouping: string;
}

/** Returns how a language writes numbers: the browser's, unless another is given. */
export function getNumberFormat(language?: string): NumberFormat {
  const parts = new Intl.NumberFormat(language).formatToParts(1234567.5);
  const find = (type: string) => parts.find((part) => part.type === type)?.value;
  return { decimal: find("decimal") ?? ".", grouping: find("group") ?? "," };
}

/**
 * Reads a typed number, or returns `null` if it isn't one. Phones' keypads and browsers' languages
 * don't always agree, so both "1.5" and "1,5" are one and a half anywhere. A lone separator groups
 * digits only where the language groups with it and three digits follow, like "1,234" in English.
 */
export function parseNumber(
  typed: string,
  format: NumberFormat = getNumberFormat(),
): number | null {
  const text = toLatinDigits(typed)
    .replace(/[\s\p{Cf}'’]/gu, "")
    .replace(/[−–]/g, "-")
    // Arabic separators can only mean one thing
    .replace(/٬/g, "")
    .replace(/٫/g, ".");
  const match = /^([+-]?)([\d.,]*)$/.exec(text);
  if (match === null) {
    return null;
  }
  const [, sign, digits = ""] = match;
  const separators = digits.replace(/\d/g, "");
  const last = separators.slice(-1);
  const isDecimal =
    separators.length === 1
      ? last !== format.grouping || !/^[1-9]\d{0,2}[.,]\d{3}$/.test(digits)
      : new Set(separators).size === 2;
  const [whole = "", fraction = "", ...rest] = isDecimal ? digits.split(last) : [digits];
  // Groups have three digits, other than in India, where they can have two
  const isGrouped = /^\d*$/.test(whole) || /^\d{1,3}([.,]\d{2,3})*[.,]\d{3}$/.test(whole);
  if (rest.length > 0 || !isGrouped || whole + fraction === "") {
    return null;
  }
  const value = Number(`${sign}${whole.replace(/[.,]/g, "") || "0"}.${fraction || "0"}`);
  return Number.isFinite(value) ? value : null;
}

/** Writes a number to edit, in a form that `parseNumber` reads as the same number. */
export function formatForTyping(value: number, language?: string): string {
  return value.toLocaleString(language, { useGrouping: false, maximumFractionDigits: 12 });
}

/** Digits that languages have their own of, by the code of their zero: Arabic, Persian, and more. */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xff10];

function toLatinDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.charCodeAt(0);
    const zero = ZEROS.find((start) => code >= start && code < start + 10);
    return zero === undefined ? digit : String(code - zero);
  });
}
