import { LiveValue } from "../live/values/LiveValue";
import type { SlideObject } from "../types/SlideObject";
import { variableStore } from "./variableStore";

export interface VariableOptions {
  /** What the variable is called in the navigator, and beside a `VariableSlider`. */
  readonly name?: string;
  /** The least and most that a number can be set to. */
  readonly min?: number;
  readonly max?: number;
  /** What numbers are rounded to a multiple of, counting from `min`, when they're set by hand. */
  readonly step?: number;
}

/**
 * A value that builds can animate, and that can be changed by hand while presenting. Any property
 * of any object can follow it, on any slide, like any other `LiveValue`.
 */
export interface Variable<T> extends LiveValue<T>, VariableOptions {
  /** Returns the value now, or what it's changing to. */
  get(): T;

  /**
   * Changes the value by hand, until a build changes it. Before the presentation starts, this
   * changes what it starts as. Numbers stay between `min` and `max`, on a `step`.
   *
   * @param duration How long the change takes, in milliseconds. By default, it's 400, or 0 while an
   *   object is dragged.
   */
  set(value: T | ((current: T) => T), duration?: number): void;

  /** Goes back to what the builds say the value should be. */
  reset(): void;

  /**
   * Calls a function whenever the value that's shown changes, including partway through a build.
   * Returns a function that stops doing so.
   */
  subscribe(listener: (value: T) => void): () => void;
}

/** What animations of a variable change, as if it were an object with one property. */
export interface VariableState<T> extends SlideObject {
  readonly value: T;
}

/**
 * Makes a value that a presentation's builds, and the person presenting it, can both change:
 *
 * ```ts
 * const rate = Variable(6, { name: "Yearly return", min: 0, max: 12, step: 0.5 });
 * const label = Text(rate, { format: { suffix: "%" } });
 * const knob = Circle({ x: rate.map(toX), onDrag: ({ x }) => rate.set(fromX(x)) });
 * const build = Animate(rate, { value: 9 });
 * ```
 */
export function Variable<T>(initialValue: T, options: VariableOptions = {}): Variable<T> {
  const variable: Variable<T> = {
    ...options,
    ...LiveValue(() => variableStore.read(variable) as T),
    get: () => variableStore.read(variable) as T,
    set: (value, duration = variableStore.changeDuration) => {
      const { initialValues, sessions } = variableStore;
      const getNewValue = (current: unknown) =>
        constrain(
          typeof value === "function" ? (value as (current: T) => T)(current as T) : value,
          options,
        );
      if (sessions.size === 0) {
        // Nothing is presenting yet, like while images load, so it starts out as this instead
        initialValues.set(variable, getNewValue(initialValues.get(variable)));
      }
      sessions.forEach((session) =>
        session.set(variable, getNewValue(session.getValue(variable)), duration),
      );
    },
    reset: () => variableStore.sessions.forEach((session) => session.reset([variable])),
    subscribe: (listener) => variableStore.subscribe(variable, listener),
  };
  variableStore.initialValues.set(variable, initialValue);
  return variable;
}

/** Whether something, like what an animation changes, is a variable. */
export function isVariable(value: unknown): value is Variable<unknown> {
  return variableStore.initialValues.has(value as Variable<unknown>);
}

function constrain<T>(value: T, { max = Infinity, min = -Infinity, step = 0 }: VariableOptions): T {
  if (typeof value !== "number") {
    return value;
  }
  const start = Number.isFinite(min) ? min : 0;
  // Fixed to 10 places, since adding steps like 0.1 isn't exact
  const stepped =
    step > 0 ? Number((start + Math.round((value - start) / step) * step).toFixed(10)) : value;
  return Math.min(max, Math.max(min, stepped)) as T;
}
