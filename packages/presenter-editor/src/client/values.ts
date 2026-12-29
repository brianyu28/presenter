import type { Color, LinearGradient } from "presenter";

/** Properties whose values are written as constants, like `Anchor.CENTER`. */
const ANCHOR = {
  name: "Anchor",
  values: [
    "top-left",
    "top",
    "top-right",
    "left",
    "center",
    "right",
    "bottom-left",
    "bottom",
    "bottom-right",
  ],
};

export const ENUMS: Record<string, { readonly name: string; readonly values: string[] }> = {
  alignment: { name: "Alignment", values: ["left", "center", "right"] },
  anchor: ANCHOR,
  fromAnchor: ANCHOR,
  toAnchor: ANCHOR,
  route: { name: "LineRoute", values: ["straight", "elbow", "curved"] },
  fontStyle: { name: "FontStyle", values: ["normal", "italic", "oblique"] },
  verticalAlignment: { name: "VerticalAlignment", values: ["top", "middle", "bottom"] },
};

/** Returns a name to show for one of several values, like “Top left” for `top-left`. */
export function getChoiceLabel(value: string): string {
  const words = value
    .replace(/[_-]+/g, " ")
    .replace(/(?<=[a-z])(?=[A-Z])/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function isColor(value: unknown): value is Color {
  return typeof value === "object" && value !== null && "red" in value && "alpha" in value;
}

export function isGradient(value: unknown): value is LinearGradient {
  return typeof value === "object" && value !== null && "colors" in value && "stops" in value;
}

export function getHexString({ alpha, blue, green, red }: Color): string {
  const channels = [red, green, blue, ...(alpha === 1 ? [] : [alpha * 255])];
  return `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

export function getColorFromHex(hex: string, alpha: number): Color {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return { red, green, blue, alpha };
}

export function roundTo(value: number, decimalPlaces: number): number {
  const factor = 10 ** decimalPlaces;
  // Adding zero avoids negative zero
  return Math.round(value * factor) / factor + 0;
}

/** Returns the number with the fewest decimal places that's close enough to another number. */
export function simplifyNumber(value: number, tolerance: number): number {
  for (let places = 0; places < 6; places++) {
    const rounded = roundTo(value, places);
    if (Math.abs(rounded - value) <= tolerance) {
      return rounded;
    }
  }
  return value;
}

/** Returns the number that was meant, without the tiny errors that calculating it added. */
export function removeNoise(value: number, magnitude: number): number {
  const tolerance = 1e-14 * Math.max(Math.abs(value), Math.abs(magnitude));
  for (let places = 0; places <= 15; places++) {
    const rounded = Number(value.toFixed(places));
    if (Math.abs(rounded - value) <= tolerance) {
      return rounded + 0;
    }
  }
  return value;
}

/** Moves a number's decimal point to the right, or to the left if `places` is negative. */
export function shiftDecimal(value: number, places: number): number {
  // Multiplying would add tiny errors, like 0.07 * 100
  const [digits, exponent = "0"] = String(value).split("e");
  return Number(`${digits}e${Number(exponent) + places}`);
}

/** Whether two values are the same, including everything in lists and objects. */
export function areEqual(a: unknown, b: unknown, tolerance = 1e-6): boolean {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= tolerance;
  }
  if (isColor(a) && isColor(b)) {
    return getHexString(a) === getHexString(b);
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return a === b;
  }
  const [aEntries, bEntries] = [Object.entries(a), Object.entries(b)];
  return (
    Array.isArray(a) === Array.isArray(b) &&
    aEntries.length === bEntries.length &&
    aEntries.every(
      ([key, value]) => key in b && areEqual(value, (b as Record<string, unknown>)[key], tolerance),
    )
  );
}

/** Properties that hide an object, or part of it, when they're zero, so animations can show it. */
export const VISIBILITY_KEYS = ["opacity", "drawn", "length", "paragraphs"];

/** Whether a property is a fraction that's always between 0 and 1, like opacity. */
export function isUnitFraction(key: string): boolean {
  return /^(opacity|drawn)/.test(key);
}
