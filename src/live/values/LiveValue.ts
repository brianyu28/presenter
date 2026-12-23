import { LiveResponse } from "../protocol/log";
import { ReactionEvent } from "../protocol/messages";

/**
 * Where a live value keeps the function that reads it. Shared between copies of Presenter.js.
 *
 * It's a symbol, typed as a string: TypeScript gives each copy's symbol a type of its own, so a
 * library with its own copy of Presenter.js would have slides that don't fit in a presentation.
 */
export const LIVE_VALUE = Symbol.for("presenter.liveValue") as unknown as "~presenter.liveValue";

/**
 * A value that comes from the live audience, like how many people chose each option, and changes
 * while a slide is showing. Any property of any object can be a live value; Presenter.js reads it
 * each time it draws, and animates from the old value to the new one when it changes.
 */
export interface LiveValue<T> {
  readonly [LIVE_VALUE]: (data: LiveData) => T;

  /** Returns a live value computed from this one, like `guess.mean.map((m) => m * 2)`. */
  map<U>(transform: (value: T) => U): LiveValue<U>;
}

/** A property that can be a plain value or a live one. */
export type Live<T> = T | LiveValue<T>;

/** An object's properties, any of which can be live values. */
export type LiveProps<T> = {
  readonly [K in keyof T]?: K extends "objectType" ? T[K] : Live<T[K]>;
};

/** An input, as far as live values need to know about it. */
export interface LiveDataSource {
  readonly id: string;
  readonly allowMultiple: boolean;
  /** Responses to show in sample data mode, and when the presentation isn't live, as in exports. */
  readonly sampleResponses: () => readonly LiveResponse[];
}

/** What live values are read from. */
export interface LiveData {
  /** Whether this is sample data, rather than real responses. */
  readonly isSample: boolean;
  /** When this data changed, in milliseconds since 1970, for values that decay. */
  readonly time: number;
  /** Returns an input's responses, oldest first. */
  responses(source: LiveDataSource): readonly LiveResponse[];
  /** Returns reactions to an input received since a time, oldest first. */
  reactions(input: string, since: number): readonly ReactionEvent[];
  /** Returns how many of each reaction an input has received in all. */
  reactionTotals(input: string): Readonly<Record<string, number>>;
  /** The audience page's address, if the presentation is live. */
  readonly audienceUrl: string | null;
  /** How many audience members are connected. */
  readonly viewers: number;
}

/**
 * Whether any live values exist, so that presentations without them skip looking. Shared like
 * `LIVE_VALUE`.
 */
export const liveValueRegistry = ((globalThis as Record<symbol, unknown>)[
  Symbol.for("presenter.liveValueRegistry")
] ??= { exists: false }) as { exists: boolean };

/**
 * Makes a live value from a function that reads it. The function runs once each time the data
 * changes, so what it returns should depend only on the data.
 */
export function LiveValue<T>(read: (data: LiveData) => T): LiveValue<T> {
  liveValueRegistry.exists = true;
  // Slides are drawn many times between changes to the data, so each value is computed once for all
  let last: { readonly data: LiveData; readonly value: T } | null = null;
  const readOnce = (data: LiveData): T => {
    if (last?.data !== data) {
      last = { data, value: read(data) };
    }
    return last.value;
  };
  return {
    [LIVE_VALUE]: readOnce,
    map: (transform) => LiveValue((data) => transform(readOnce(data))),
  };
}

/**
 * Returns a live value computed from several, like
 * `LiveValue.combine([count, total], (count, total) => count / total)`. Plain values can be
 * mixed in too.
 */
LiveValue.combine = function combine<const T extends readonly unknown[], U>(
  values: { readonly [K in keyof T]: Live<T[K]> },
  transform: (...values: T) => U,
): LiveValue<U> {
  return LiveValue((data) =>
    transform(...(values.map((value) => readLive(value, data)) as unknown as T)),
  );
};

export function isLiveValue(value: unknown): value is LiveValue<unknown> {
  return typeof value === "object" && value !== null && LIVE_VALUE in value;
}

/** Reads a value that may be live. */
function readLive<T>(value: Live<T>, data: LiveData): T {
  return isLiveValue(value) ? (value as LiveValue<T>)[LIVE_VALUE](data) : (value as T);
}
