import { getLocalStorage } from "./getLocalStorage";
import { getPresentationStorageKey } from "./storageConsts";
import { StorageState } from "./StorageState";

export function storePresentationState({ title, slideIndex, buildIndex }: StorageState) {
  try {
    getLocalStorage()?.setItem(
      getPresentationStorageKey(title),
      JSON.stringify({ title, slideIndex, buildIndex, timestamp: Date.now() }),
    );
  } catch {
    // Storage may be full. Restoring the position is optional, so keep presenting without it.
  }
}
