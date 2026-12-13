const loggedWarnings = new Set<string>();

/** Logs a warning the first time it happens, since slides can be drawn many times per second. */
export function warnOnce(message: string): void {
  if (!loggedWarnings.has(message)) {
    loggedWarnings.add(message);
    console.warn(message);
  }
}
