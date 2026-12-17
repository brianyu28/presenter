const warnedKeys = new Set<string>();

/** Logs a warning the first time that it's given a key, since scenes are drawn many times a second. */
export function warnOnce(key: string, message: string): void {
  if (!warnedKeys.has(key)) {
    warnedKeys.add(key);
    console.warn(message);
  }
}
