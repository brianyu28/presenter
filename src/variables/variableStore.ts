import type { Variable } from "./Variable";
import type { VariableSession } from "./VariableSession";

/** A variable, whatever it holds. */
export type AnyVariable = Variable<any>;

/** What variables are, leaving out any that are still what they started as. */
export type VariableValues = ReadonlyMap<AnyVariable, unknown>;

/** A change to a variable that's partway through. */
export interface VariableChange {
  /** What it was before, which isn't where it's changing from if it was already changing. */
  readonly before: unknown;
  readonly from: unknown;
  readonly to: unknown;
  /** How far it is, from 0 to 1, after easing. */
  readonly proportion: number;
  /**
   * Whether the variable passes through the values between, like a number. Otherwise it's already
   * `to`, and the objects that follow it blend from how they looked before.
   */
  readonly isBlended: boolean;
}

/** What every variable is at a moment in a presentation. */
export interface VariableMoment {
  readonly values: VariableValues;
  readonly changes: ReadonlyMap<AnyVariable, VariableChange>;
}

interface Subscriber {
  readonly variable: AnyVariable;
  readonly listener: (value: any) => void;
  last: unknown;
}

/**
 * What variables are read from. Slides are drawn all at once, so whatever draws one says which
 * moment it's for with `during`, and anything read until then is from that moment.
 */
class VariableStore {
  /** What each variable started as, in the order that they were made. */
  readonly initialValues = new Map<AnyVariable, unknown>();
  /** The presentations that are being presented on this page, where values are set by hand. */
  readonly sessions = new Set<VariableSession>();
  /** How long a change by hand takes, unless it says. It's 0 while something is dragged. */
  changeDuration = 400;
  /** What's being drawn, or `null` between drawings. */
  moment: VariableMoment | null = null;
  private reads: Map<AnyVariable, unknown> | null = null;
  private readonly subscribers = new Set<Subscriber>();

  /** Calls a function that reads variables, with what they are at a moment. */
  during<T>(moment: VariableMoment, read: () => T): T {
    const outer = this.moment;
    this.moment = moment;
    try {
      return read();
    } finally {
      this.moment = outer;
    }
  }

  /** What a variable is now, or what it's changing to if nothing is being drawn. */
  read(variable: AnyVariable): unknown {
    const { initialValues, moment } = this;
    const session = moment === null ? this.getSession(variable) : undefined;
    const value =
      session !== undefined
        ? session.getValue(variable)
        : moment?.values.has(variable)
          ? moment.values.get(variable)
          : initialValues.get(variable);
    this.reads?.set(variable, value);
    return value;
  }

  /** Calls a function whenever `notify` is called after a variable has changed. */
  subscribe(variable: AnyVariable, listener: Subscriber["listener"]): () => void {
    const subscriber = { variable, listener, last: this.read(variable) };
    this.subscribers.add(subscriber);
    return () => this.subscribers.delete(subscriber);
  }

  /** Tells subscribers about variables that have changed by now in a presentation. */
  notify(session: VariableSession): void {
    for (const subscriber of [...this.subscribers]) {
      const value = this.read(subscriber.variable);
      if (!Object.is(value, subscriber.last) && this.getSession(subscriber.variable) === session) {
        subscriber.last = value;
        try {
          subscriber.listener(value);
        } catch (error) {
          console.error("A variable's listener failed:", error);
        }
      }
    }
  }

  /** Returns the presentation that a variable belongs to, if there are several on the page. */
  private getSession(variable: AnyVariable): VariableSession | undefined {
    const sessions = [...this.sessions].reverse();
    return sessions.find((session) => session.hasBuildFor(variable)) ?? sessions[0];
  }

  /** Calls a function, and returns what it read too, to know when it needs calling again. */
  track<T>(read: () => T): { readonly value: T; readonly reads: VariableValues } {
    const outer = this.reads;
    const reads = new Map<AnyVariable, unknown>();
    this.reads = reads;
    try {
      return { value: read(), reads };
    } finally {
      this.reads = outer;
      reads.forEach((value, variable) => outer?.set(variable, value));
    }
  }

  /** Whether variables are still what they were when they were read. */
  areCurrent(reads: VariableValues): boolean {
    let areCurrent = true;
    // Reads all of them, since whatever is being tracked now depends on them too
    reads.forEach((value, variable) => {
      areCurrent = Object.is(this.read(variable), value) && areCurrent;
    });
    return areCurrent;
  }
}

/** The variables on this page, shared by every copy of Presenter.js on it. */
export const variableStore: VariableStore = ((globalThis as Record<symbol, unknown>)[
  Symbol.for("presenter.variableStore")
] ??= new VariableStore()) as VariableStore;
