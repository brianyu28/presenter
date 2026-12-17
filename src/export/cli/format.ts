import path from "path";

/** Returns a path relative to where the command was run, if it's in there. */
export function getDisplayPath(filename: string): string {
  const relativePath = path.relative(process.cwd(), filename);
  return relativePath.startsWith("..") ? filename : relativePath;
}

/**
 * Writes a time in a video like a clock does, like `1:05.25`, which `--from` and `--to` accept. It's
 * rounded down to the hundredth of a second, so that `--from` at that time includes the frame there.
 */
export function getClockText(milliseconds: number): string {
  const hundredths = Math.max(Math.floor(milliseconds / 10), 0);
  const seconds = (hundredths % 6000) / 100;
  return `${Math.floor(hundredths / 6000)}:${seconds.toFixed(2).padStart(5, "0")}`;
}

/** Writes a number of things, like `1 slide` or `12 slides`. */
export function getCountText(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
