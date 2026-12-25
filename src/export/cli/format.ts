import path from "path";

/** Returns a path relative to where the command was run, if it's in there. */
export function getDisplayPath(filename: string): string {
  const relativePath = path.relative(process.cwd(), filename);
  return relativePath.startsWith("..") ? filename : relativePath;
}

/** Adds a file extension like `.pdf` to a path, unless the path already ends with it. */
export function withExtension(filename: string, extension: string): string {
  return filename.toLowerCase().endsWith(extension) ? filename : filename + extension;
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

/** Writes how long something took, to the tenth of a second, like `4.2s`, `5m 4.2s`, or `1h 0m 12.5s`. */
export function getElapsedText(milliseconds: number): string {
  // Rounded first, so that 59.96 seconds is a minute rather than 60.0 seconds
  const tenths = Math.max(Math.round(milliseconds / 100), 0);
  const hours = Math.floor(tenths / 36000);
  const minutes = Math.floor((tenths % 36000) / 600);
  const seconds = `${((tenths % 600) / 10).toFixed(1)}s`;
  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}`;
  }
  return minutes > 0 ? `${minutes}m ${seconds}` : seconds;
}

/** Writes a number of things, like `1 slide` or `12 slides`. */
export function getCountText(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
