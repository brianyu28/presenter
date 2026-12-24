import type { BuildPosition } from "../live/protocol/channels";
import { Easing } from "../types/Easing";
import type { Presentation } from "../types/Presentation";
import { createListeners } from "../utils/core/createListeners";
import {
  getVariableBuilds,
  getVariableMoment,
  HandSetValues,
  MomentBuilder,
} from "./getVariableMoment";
import { AnyVariable, variableStore } from "./variableStore";

/** A change by hand that's under way. */
interface HandChange {
  /** How many builds had changed the variable, since the change only shows while that many have. */
  readonly count: number;
  readonly before: unknown;
  readonly from: unknown;
  readonly start: number;
  readonly duration: number;
}

/** A value set by hand, for another window, with its variable's place in the order they're made. */
export type SharedValue = readonly [variableIndex: number, count: number, value: unknown];

/**
 * The values that have been set by hand while presenting. Each is kept with how many builds had
 * changed its variable by then, and applies wherever that many have. That way, it lasts until a
 * build changes the variable, and any build can still be drawn in any order.
 */
export class VariableSession implements HandSetValues {
  private readonly handSet = new Map<AnyVariable, Map<number, unknown>>();
  private readonly changes = new Map<AnyVariable, HandChange>();
  private readonly listeners = createListeners();

  /** Goes up whenever a value is set by hand or put back. */
  version = 0;

  constructor(
    private readonly presentation: Presentation,
    /** Returns the build that's showing. */
    private readonly getPosition: () => BuildPosition,
  ) {}

  /** Calls a function whenever a value is set by hand or put back. */
  subscribe(listener: () => void): () => void {
    return this.listeners.subscribe(listener);
  }

  /** Whether any change is still partway through, so that the slide needs drawing again. */
  get isChanging(): boolean {
    const now = performance.now();
    for (const [variable, { duration, start }] of this.changes) {
      if (now - start >= duration) {
        this.changes.delete(variable);
      }
    }
    return this.changes.size > 0;
  }

  /** Whether any of the presentation's builds change a variable. */
  hasBuildFor(variable: AnyVariable): boolean {
    return getVariableBuilds(this.presentation.slides).some(({ variables }) =>
      variables.has(variable),
    );
  }

  /** Returns what a variable is at the build that's showing, or what it's changing to. */
  getValue(variable: AnyVariable): unknown {
    return this.getMoment().getSettledValue(variable);
  }

  set(variable: AnyVariable, value: unknown, duration: number): void {
    const moment = this.getMoment();
    if (Object.is(moment.getSettledValue(variable), value)) {
      return;
    }
    const values = this.handSet.get(variable) ?? new Map<number, unknown>();
    this.handSet.set(variable, values.set(moment.getCount(variable), value));
    this.startChange(variable, value, moment, duration);
    this.changed();
  }

  /** Puts variables back to what builds say they are, on every slide. */
  reset(variables: readonly AnyVariable[] = [...this.handSet.keys()], duration = 400): void {
    const moment = this.getMoment();
    variables.forEach((variable) => this.handSet.delete(variable));
    const newMoment = this.getMoment();
    for (const variable of variables) {
      this.startChange(variable, newMoment.getSettledValue(variable), moment, duration);
    }
    this.changed();
  }

  /** Forgets the values that were set after a build, before it plays again. */
  forgetAfter({ slide, build }: BuildPosition): void {
    const moment = this.getMoment({ slide, build });
    const previousMoment = this.getMoment({ slide, build: build - 1 });
    let isForgotten = false;
    for (const [variable, values] of this.handSet) {
      const count = moment.getCount(variable);
      if (count > previousMoment.getCount(variable)) {
        const later = [...values.keys()].filter((key) => key >= count);
        later.forEach((key) => values.delete(key));
        isForgotten ||= later.length > 0;
      }
    }
    if (isForgotten) {
      this.changed();
    }
  }

  /** Returns every value, to send to another window that's showing the same presentation. */
  share(): SharedValue[] {
    const variables = [...variableStore.initialValues.keys()];
    return [...this.handSet].flatMap(([variable, values]) =>
      [...values].map(([count, value]) => [variables.indexOf(variable), count, value] as const),
    );
  }

  /** Replaces every value with those from another window. */
  receive(shared: readonly SharedValue[]): void {
    const variables = [...variableStore.initialValues.keys()];
    this.handSet.clear();
    for (const [index, count, value] of shared) {
      const variable = variables[index];
      if (variable !== undefined) {
        const values = this.handSet.get(variable) ?? new Map<number, unknown>();
        this.handSet.set(variable, values.set(count, value));
      }
    }
    this.changed();
  }

  applyValues(moment: MomentBuilder, variables: Iterable<AnyVariable> = this.handSet.keys()): void {
    for (const variable of variables) {
      const values = this.handSet.get(variable);
      const count = moment.getCount(variable);
      if (values?.has(count)) {
        moment.change(variable, values.get(count));
      }
    }
  }

  applyChanges(moment: MomentBuilder): void {
    for (const [variable, { before, count, duration, from, start }] of this.changes) {
      const progress = getProgress(start, duration);
      if (moment.getCount(variable) === count && progress < 1) {
        const to = moment.getSettledValue(variable);
        moment.change(variable, to, Easing.CUBIC(progress), { before, from });
      }
    }
  }

  private getMoment({ slide, build }: BuildPosition = this.getPosition()): MomentBuilder {
    return getVariableMoment(this.presentation, { slideIndex: slide, buildIndex: build }, this);
  }

  /** Starts changing a variable to a value from what it is at a moment. */
  private startChange(
    variable: AnyVariable,
    to: unknown,
    moment: MomentBuilder,
    duration: number,
  ): void {
    const running = moment.changes.get(variable);
    const previous = this.changes.get(variable);
    // Something that's switched back partway, like from true to false, goes back from where it was
    const isUndone = running?.isBlended === false && Object.is(running.from, to);
    const progress =
      isUndone && previous !== undefined ? 1 - getProgress(previous.start, previous.duration) : 0;
    this.changes.set(variable, {
      count: moment.getCount(variable),
      before: moment.getSettledValue(variable),
      from: moment.getValue(variable),
      start: performance.now() - progress * duration,
      duration,
    });
  }

  private changed(): void {
    this.version++;
    this.listeners.notify();
  }
}

function getProgress(start: number, duration: number): number {
  return duration <= 0 ? 1 : Math.min(1, Math.max(0, performance.now() - start) / duration);
}
