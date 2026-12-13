/**
 * Returns local storage, or `null` where the browser blocks access to it (e.g. in a sandboxed
 * iframe, where even reading `window.localStorage` throws).
 */
export function getLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
