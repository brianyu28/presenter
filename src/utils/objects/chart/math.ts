import { Color } from "../../../types/Color";

export function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

/** Limits a number to between 0 and 1. */
export function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function blendColors(from: Color, to: Color, progress: number): Color {
  if (progress <= 0 || from === to) {
    return from;
  }
  if (progress >= 1) {
    return to;
  }
  return Color(
    lerp(from.red, to.red, progress),
    lerp(from.green, to.green, progress),
    lerp(from.blue, to.blue, progress),
    lerp(from.alpha, to.alpha, progress),
  );
}

export function fadeColor(color: Color, opacity: number): Color {
  return Color(color.red, color.green, color.blue, color.alpha * opacity);
}

/** Returns black or white, whichever is easier to read on a color. */
export function getReadableColor(background: Color): Color {
  const [red, green, blue] = [background.red, background.green, background.blue].map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  // White is kept on colors like a medium blue, where people find it easier to read
  return luminance > 0.36 ? Color("#191919") : Color.WHITE;
}

/** Tells apart keys that are the same by how many came before, so each one is different. */
export function getUniqueKeys(keys: readonly string[]): string[] {
  const counts = new Map<string, number>();
  return keys.map((key) => {
    const count = counts.get(key) ?? 0;
    counts.set(key, count + 1);
    return count === 0 ? key : `${key}\u0000${count}`;
  });
}

/**
 * Combines the order of keys before and after a change: the new order, with keys that were removed
 * kept after the key they followed, so that they shrink away where they were.
 */
export function mergeKeys(from: readonly string[], to: readonly string[]): string[] {
  const kept = new Set(to);
  const removedAfter = new Map<string | null, string[]>();
  let previous: string | null = null;
  for (const key of from) {
    if (kept.has(key)) {
      previous = key;
    } else {
      const removed = removedAfter.get(previous);
      if (removed === undefined) {
        removedAfter.set(previous, [key]);
      } else {
        removed.push(key);
      }
    }
  }
  return [
    ...(removedAfter.get(null) ?? []),
    ...to.flatMap((key) => [key, ...(removedAfter.get(key) ?? [])]),
  ];
}
