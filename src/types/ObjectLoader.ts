/**
 * Loads what objects need to be drawn, like optional packages. Objects that need one carry it, so
 * that Presenter.js can draw them without depending on those packages.
 */
export interface ObjectLoader {
  /** Calls a function whenever objects that were drawn before they were ready can be drawn. */
  readonly subscribe: (listener: () => void) => () => void;
}

/** Whether what an object needs has loaded, along with what it made if so. */
export type LoadingStatus<T extends object = object> =
  | ({ readonly status: "ready" } & T)
  | { readonly status: "loading" }
  /** It couldn't load, such as when its packages aren't installed. */
  | { readonly status: "failed"; readonly error: Error };
