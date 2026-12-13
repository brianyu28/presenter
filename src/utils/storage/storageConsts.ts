const LOCAL_STORAGE_KEY_PREFIX = "presenterState";

/**
 * Returns the key for a presentation's saved position. Includes the page and title so that
 * presentations sharing an origin don't overwrite each other's position.
 */
export function getPresentationStorageKey(title: string): string {
  return `${LOCAL_STORAGE_KEY_PREFIX}:${window.location.pathname}:${title}`;
}
