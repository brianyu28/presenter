import { Color } from "presenter";

import { splitChars } from "../document";
import { type StyledChar } from "../highlight";

/** Color `n` of the 256-color palette, as in `ESC[38;5;nm`. */
function color256(n: number, palette: readonly Color[]): Color | null {
  if (n < 16) return palette[n] ?? null;
  if (n < 232) {
    const levels = [0, 95, 135, 175, 215, 255];
    const i = n - 16;
    return Color(levels[Math.floor(i / 36)]!, levels[Math.floor(i / 6) % 6]!, levels[i % 6]!);
  }
  if (n < 256) {
    const gray = 8 + (n - 232) * 10;
    return Color(gray, gray, gray);
  }
  return null;
}

/** The style of text so far, which escape codes change. */
export interface AnsiState {
  color: Color | null;
  isDim: boolean;
}

/**
 * Colored lines from text with ANSI escape codes. Supports foreground colors (basic, bright, 256,
 * and 24-bit) and dim; ignores other codes. `state` carries the style across calls.
 */
export function parseAnsi(
  text: string,
  color: Color,
  palette: readonly Color[],
  state: AnsiState = { color: null, isDim: false },
): StyledChar[][] {
  const lines: StyledChar[][] = [[]];
  // An escape code, an OSC sequence like a link, a character set, a line break, a tab, or any one character
  // eslint-disable-next-line no-control-regex
  const pattern =
    /\x1b\[([0-9;?]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()].|\r\n|\r|\t|[^]/gu;
  for (const match of text.matchAll(pattern)) {
    const [whole, params, command] = match;
    if (command !== undefined) {
      if (command === "m") applySgr(params ?? "", state, palette);
      continue;
    }
    if (whole.startsWith("\x1b") || whole === "\r") continue;
    if (whole === "\n" || whole === "\r\n") {
      lines.push([]);
      continue;
    }
    const line = lines.at(-1)!;
    const base = state.color ?? color;
    const charColor = state.isDim ? Color(base.red, base.green, base.blue, base.alpha * 0.6) : base;
    const chars = whole === "\t" ? [..." ".repeat(8 - (line.length % 8))] : splitChars(whole);
    for (const char of chars) line.push({ char, color: charColor });
  }
  return lines;
}

/** Applies SGR codes, like `32` or `38;5;n`, to `state`. */
function applySgr(params: string, state: AnsiState, palette: readonly Color[]) {
  const codes = params === "" ? [0] : params.split(";").map((p) => Number(p) || 0);
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!;
    if (code === 0) {
      state.color = null;
      state.isDim = false;
    } else if (code === 2) {
      state.isDim = true;
    } else if (code === 22) {
      state.isDim = false;
    } else if (code >= 30 && code <= 37) {
      state.color = palette[code - 30] ?? null;
    } else if (code >= 90 && code <= 97) {
      state.color = palette[code - 90 + 8] ?? null;
    } else if (code === 39) {
      state.color = null;
    } else if (code === 38 || code === 48) {
      // 5;n or 2;r;g;b. Backgrounds (48) are parsed but ignored.
      const mode = codes[i + 1];
      const color =
        mode === 5
          ? color256(codes[i + 2] ?? 0, palette)
          : mode === 2
            ? Color(codes[i + 2] ?? 0, codes[i + 3] ?? 0, codes[i + 4] ?? 0)
            : null;
      if (code === 38 && color !== null) state.color = color;
      i += mode === 5 ? 2 : mode === 2 ? 4 : 0;
    }
  }
}
