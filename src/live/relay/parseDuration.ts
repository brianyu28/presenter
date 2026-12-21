const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 } as const;

/**
 * Reads a length of time like "30d", "12h", "90m" or "2w" as milliseconds, or "never" as `null`.
 * Throws for anything else.
 */
export function parseDuration(text: string): number | null {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === "never") {
    return null;
  }
  const match = /^(\d+(?:\.\d+)?)\s*(m|h|d|w)$/.exec(trimmed);
  if (match === null) {
    throw new Error(`"${text}" isn't a time like 30d, 12h or 90m, or "never".`);
  }
  return Number(match[1]) * UNITS[match[2] as keyof typeof UNITS];
}
