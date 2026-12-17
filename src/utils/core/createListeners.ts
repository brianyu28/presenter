import { ObjectLoader } from "../../types/ObjectLoader";

/** Keeps track of an object loader's listeners, and calls them all when more can be drawn. */
export function createListeners(): ObjectLoader & { readonly notify: () => void } {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => listeners.forEach((listener) => listener()),
  };
}
