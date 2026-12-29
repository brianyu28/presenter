import { defined } from "../utils/core/defined";

export interface Color {
  /** Red channel, in [0, 255] */
  readonly red: number;

  /** Green channel, in [0, 255] */
  readonly green: number;

  /** Blue channel, in [0, 255] */
  readonly blue: number;

  /** Alpha channel, in [0, 1] */
  readonly alpha: number;
}

export function Color(color: Partial<Color> | string): Color;
export function Color(red: number, green: number, blue: number, alpha?: number): Color;
export function Color(
  color: Partial<Color> | string | number,
  green: number = 0,
  blue: number = 0,
  alpha: number = 1,
): Color {
  if (typeof color === "string") {
    const hexString = expandShorthandHex(color.replace("#", ""));

    if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(hexString)) {
      console.warn("Invalid hex color format:", color);
      return DEFAULT_COLOR;
    }

    const hex = parseInt(hexString, 16);

    if (hexString.length === 6) {
      return {
        red: (hex >> 16) & 255,
        green: (hex >> 8) & 255,
        blue: hex & 255,
        alpha: 1,
      };
    }

    return {
      red: (hex >> 24) & 255,
      green: (hex >> 16) & 255,
      blue: (hex >> 8) & 255,
      alpha: (hex & 255) / 255,
    };
  } else if (typeof color === "number") {
    return {
      red: color,
      green: green ?? 0,
      blue: blue ?? 0,
      alpha: alpha ?? 1,
    };
  }

  return {
    red: 0,
    green: 0,
    blue: 0,
    alpha: 1,
    ...defined(color),
  };
}

/** Expands shorthand hex (e.g. "f80" or "f808") to its full form by doubling each digit. */
function expandShorthandHex(hexString: string): string {
  return hexString.length === 3 || hexString.length === 4
    ? hexString.replace(/./g, "$&$&")
    : hexString;
}

Color.BLACK = Color(0, 0, 0);
Color.BLUE = Color(0, 0, 255);
Color.GREEN = Color(0, 255, 0);
Color.RED = Color(255, 0, 0);
Color.TRANSPARENT = Color(0, 0, 0, 0);
Color.WHITE = Color(255, 255, 255);

export const DEFAULT_COLOR: Color = { red: 0, green: 0, blue: 0, alpha: 1 };
