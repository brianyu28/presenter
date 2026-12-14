import type { Color } from "presenter";

import { StaticValue } from "../shared/protocol";

/** Code for a value, and the names that it needs from `presenter`. */
interface ValueCode {
  readonly text: string;
  readonly imports: string[];
}

/** Properties whose values are written as constants, like `Anchor.CENTER`. */
export const ENUMS: Record<string, { readonly name: string; readonly values: string[] }> = {
  alignment: { name: "Alignment", values: ["left", "center", "right"] },
  anchor: {
    name: "Anchor",
    values: [
      "TopLeft",
      "Top",
      "TopRight",
      "Left",
      "Center",
      "Right",
      "BottomLeft",
      "Bottom",
      "BottomRight",
    ],
  },
};

export function isColor(value: unknown): value is Color {
  return typeof value === "object" && value !== null && "red" in value && "alpha" in value;
}

export function getHexString({ alpha, blue, green, red }: Color): string {
  const channels = [red, green, blue, ...(alpha === 1 ? [] : [alpha * 255])];
  return `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

export function getColorFromHex(hex: string, alpha: number): Color {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return { red, green, blue, alpha };
}

/** Returns code for a property's value, or null if there isn't a way to write it. */
export function getValueCode(key: string, value: unknown): ValueCode | null {
  if (isColor(value)) {
    return { text: `Color("${getHexString(value)}")`, imports: ["Color"] };
  }
  const { name, values } = ENUMS[key] ?? {};
  if (name !== undefined && typeof value === "string" && values?.includes(value)) {
    const constant = value.replace(/(?<=[a-z])(?=[A-Z])/g, "_").toUpperCase();
    return { text: `${name}.${constant}`, imports: [name] };
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? { text: String(value), imports: [] } : null;
  }
  const text = getStaticCode(value);
  return text === null ? null : { text, imports: [] };
}

function getStaticCode(value: unknown): string | null {
  if (Array.isArray(value)) {
    const items = value.map(getStaticCode);
    return items.includes(null) ? null : `[${items.join(", ")}]`;
  }
  return value === null || ["string", "number", "boolean"].includes(typeof value)
    ? JSON.stringify(value)
    : null;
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

export function areEqual(a: unknown, b: unknown, tolerance = 1e-6): boolean {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= tolerance;
  }
  if (isColor(a) && isColor(b)) {
    return getHexString(a) === getHexString(b);
  }
  return a === b || (Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b));
}

/** Returns a text object's content with a line break between lines, if each line has one style. */
export function getPlainText(content: unknown): string | null {
  if (typeof content === "string") {
    return content;
  }
  const isPlain =
    Array.isArray(content) &&
    content.every(
      (line) =>
        Array.isArray(line) &&
        line.length <= 1 &&
        line.every((unit) => typeof unit === "string" && !unit.includes("\n")),
    );
  return isPlain ? content.map((line) => line[0] ?? "").join("\n") : null;
}

/** Returns content for a text object in the same form that it was already in. */
export function getTextContent(text: string, previousContent: unknown): StaticValue {
  return typeof previousContent === "string"
    ? text
    : text.split("\n").map((line) => (line === "" ? [] : [line]));
}
