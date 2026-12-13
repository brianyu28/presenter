import { Presentation } from "../../types/Presentation";
import { getLocalStorage } from "./getLocalStorage";
import { getPresentationStorageKey } from "./storageConsts";
import { StorageState } from "./StorageState";

export function loadPresentationState(
  presentation: Presentation,
  ttlMinutes: number | null,
): StorageState | null {
  const storage = getLocalStorage();
  if (storage === null) {
    return null;
  }

  const storageKey = getPresentationStorageKey(presentation.title);
  const state = storage.getItem(storageKey);
  if (state === null) {
    return null;
  }

  // If no TTL is provided, don't use any cached data.
  if (ttlMinutes === null) {
    storage.removeItem(storageKey);
    return null;
  }

  // Check if the value is valid JSON.
  let data: unknown;
  try {
    data = JSON.parse(state);
  } catch (error) {
    console.error("Failed to parse presentation state from localStorage:", error);
    storage.removeItem(storageKey);
    return null;
  }

  const { title, timestamp } = (data ?? {}) as any;
  let { slideIndex, buildIndex } = (data ?? {}) as any;

  if (
    typeof title !== "string" ||
    typeof slideIndex !== "number" ||
    typeof buildIndex !== "number" ||
    typeof timestamp !== "number"
  ) {
    storage.removeItem(storageKey);
    return null;
  }

  // If title doesn't match, ignore the cache.
  if (title !== presentation.title) {
    storage.removeItem(storageKey);
    return null;
  }

  // Check if the value is older than the cache limit.
  if (Date.now() - timestamp > 1000 * 60 * ttlMinutes) {
    storage.removeItem(storageKey);
    return null;
  }

  // Validate slide index
  if (slideIndex > presentation.slides.length - 1) {
    slideIndex = presentation.slides.length - 1;
    buildIndex = 0;
  }

  const slide = presentation.slides[slideIndex];
  if (slide === undefined) {
    storage.removeItem(storageKey);
    return null;
  }

  // Validate build index
  if (buildIndex > slide.animations.length) {
    buildIndex = slide.animations.length;
  }

  return {
    title,
    slideIndex,
    buildIndex,
  };
}
