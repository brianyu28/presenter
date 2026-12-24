import { Text } from "../../objects/Text";
import { getCountingDecimals, VALUE_DECIMALS } from "../../text/getTextContent";
import { Animate } from "../../types/Animate";
import { Easing } from "../../types/Easing";
import { SlideObject } from "../../types/SlideObject";
import { isDeepEqual } from "../../utils/core/isDeepEqual";
import { variableStore, VariableValues } from "../../variables/variableStore";
import { liveStore } from "./liveStore";
import { isLiveValue, LIVE_VALUE, LiveData, LiveValue, liveValueRegistry } from "./LiveValue";

/** How long objects take to change when live values change, in milliseconds. */
export const LIVE_CHANGE_DURATION = 400;

type Props = Record<string, unknown>;

/** Returns an object's properties that are live values, or `null` if none are. */
function getLiveKeys(object: object): string[] | null {
  if (!liveValueRegistry.exists) {
    return null;
  }
  let keys: string[] | null = null;
  for (const key in object) {
    if (isLiveValue((object as Props)[key])) {
      (keys ??= []).push(key);
    }
  }
  return keys;
}

function pick(object: object, keys: readonly string[]): Props {
  return Object.fromEntries(keys.map((key) => [key, (object as Props)[key]]));
}

/** Returns an object with its live values read, or the object itself if it has none. */
export function resolveLiveProps<T extends object>(object: T): T {
  const keys = getLiveKeys(object);
  if (keys === null) {
    return object;
  }
  const data = liveStore.data();
  const values = keys.map((key) => [key, readSafely((object as Props)[key], data)]);
  return { ...object, ...Object.fromEntries(values) };
}

/** Returns the live values among an object's properties, to put back after resolving them. */
export function getLiveProps(object: object): Props | null {
  const keys = getLiveKeys(object);
  return keys === null ? null : pick(object, keys);
}

/** How a live value is changing, where it's used. */
interface LiveChange {
  /** The live store's version that `to` was read at, and the variables that it depends on. */
  version: number;
  variables: VariableValues;
  start: number;
  from: unknown;
  to: unknown;
  /** What was last drawn, to change from smoothly if the data changes again partway. */
  shown: unknown;
  /** For a number that a text object is counting, how many decimal places it was drawn with. */
  shownDecimals: number | null;
}

/**
 * Changes by object, then live value, then property. A build can give a property another live value,
 * and previews can draw other builds than the one that's showing, so each has its own.
 */
const changes = new WeakMap<SlideObject, WeakMap<object, Map<string, LiveChange>>>();

function getChange(original: SlideObject, key: string, value: object, data: LiveData): LiveChange {
  let byValue = changes.get(original);
  if (byValue === undefined) {
    byValue = new WeakMap();
    changes.set(original, byValue);
  }
  let byKey = byValue.get(value);
  if (byKey === undefined) {
    byKey = new Map();
    byValue.set(value, byKey);
  }

  const { version } = liveStore;
  const { value: to, reads: variables } = variableStore.track(() => readSafely(value, data));
  let change = byKey.get(key);
  if (change === undefined) {
    change = { version, variables, start: -Infinity, from: to, to, shown: to, shownDecimals: null };
    byKey.set(key, change);
    return change;
  }
  // Variables change over time themselves. Lists are read anew when anything changes, which isn't a
  // change if they hold the same things.
  if (
    change.version !== version &&
    variableStore.areCurrent(change.variables) &&
    !isDeepEqual(change.to, to)
  ) {
    const isFinished = liveStore.changedAt - change.start >= LIVE_CHANGE_DURATION;
    change.from = isFinished ? change.to : change.shown;
    change.start = liveStore.changedAt;
  }
  return Object.assign(change, { version, variables, to });
}

type AnimateObject = (
  object: SlideObject,
  animation: Animate<SlideObject>,
  proportion: number,
) => SlideObject;

/**
 * Reads the live values in a slide's object state, as the last step of finding how a slide looks.
 * When live data or a variable changes, objects animate from what they showed to the new values.
 */
export function resolveObjectState(
  objectState: Map<SlideObject, SlideObject>,
  animateObject: AnimateObject,
): void {
  if (!liveValueRegistry.exists) {
    return;
  }
  for (const [original, state] of objectState) {
    const keys = getLiveKeys(state);
    if (keys !== null) {
      objectState.set(original, followVariables(original, state, keys, animateObject));
    }
  }
}

/**
 * Reads an object's live values. Partway through a change to a variable that can't blend, like from
 * true to false, the object blends from how it looked before the change.
 */
function followVariables(
  original: SlideObject,
  state: SlideObject,
  keys: readonly string[],
  animateObject: AnimateObject,
): SlideObject {
  const { moment } = variableStore;
  if (moment === null || moment.changes.size === 0) {
    return followLiveData(original, state, keys, animateObject);
  }

  const { reads } = variableStore.track(() => resolveLiveProps(pick(state, keys)));
  if (![...reads.keys()].some((variable) => moment.changes.has(variable))) {
    return followLiveData(original, state, keys, animateObject);
  }

  /** Reads properties as they'd be if variables had other values */
  const readWith = (values: VariableValues, readKeys: readonly string[] = keys) =>
    variableStore.during(
      { values: new Map([...moment.values, ...values]), changes: new Map() },
      () => resolveLiveProps(pick(state, readKeys)),
    );

  // Which variables the object follows can depend on what they are, so look before the changes too
  const allBefore = new Map([...moment.changes].map(([variable, { from }]) => [variable, from]));
  const { reads: readsBefore } = variableStore.track(() => readWith(allBefore));
  const changes = [...moment.changes].filter(
    ([variable]) => reads.has(variable) || readsBefore.has(variable),
  );
  const jumps = changes.filter(([, { isBlended }]) => !isBlended);
  const before = new Map(jumps.map(([variable, { from }]) => [variable, from]));
  let object = variableStore.during(
    { values: new Map([...moment.values, ...before]), changes: new Map() },
    () => followLiveData(original, state, keys, animateObject),
  );
  for (const [variable, { proportion }] of jumps) {
    const from = readWith(before);
    before.delete(variable);
    const to = readWith(before);
    const changedKeys = keys.filter((key) => !isDeepEqual(from[key], to[key]));
    if (changedKeys.length > 0) {
      object = animateObject(object, Animate(original, pick(to, changedKeys)), proportion);
    }
  }

  // A number that's counting has as many decimal places as the ones that it's counting between
  if (typeof (object as Partial<Text>).value === "number" && keys.includes("value")) {
    const [from, to] = (["before", "to"] as const).map((end) =>
      readWith(new Map(changes.map(([variable, change]) => [variable, change[end]])), ["value"]),
    ) as [Props, Props];
    if (from.value !== to.value) {
      const counting = animateObject({ ...object, ...from }, Animate(original, to), 0.5);
      return { ...object, [VALUE_DECIMALS]: getCountingDecimals(counting as Text) } as SlideObject;
    }
  }
  return object;
}

/** Reads an object's live values, animating from what they were when live data changes. */
function followLiveData(
  original: SlideObject,
  state: SlideObject,
  keys: readonly string[],
  animateObject: AnimateObject,
): SlideObject {
  const data = liveStore.data();
  const now = typeof performance === "undefined" ? 0 : performance.now();
  const values: Props = {};
  // Properties that began to change at the same time animate together, like a text object's
  // `text` and `value` when a live value goes from one to the other
  const running = new Map<number, [key: string, change: LiveChange][]>();
  for (const key of keys) {
    const change = getChange(original, key, (state as unknown as Props)[key] as object, data);
    if (now - change.start < LIVE_CHANGE_DURATION) {
      values[key] = change.from;
      const others = running.get(change.start) ?? [];
      running.set(change.start, [...others, [key, change]]);
    } else {
      values[key] = change.to;
      change.shown = change.to;
      change.shownDecimals = null;
    }
  }

  let object = { ...state, ...values } as SlideObject;
  for (const [start, group] of running) {
    const decimals = group.find(([key]) => key === "value")?.[1].shownDecimals ?? null;
    const from = decimals === null ? object : { ...object, [VALUE_DECIMALS]: decimals };
    const to = Object.fromEntries(group.map(([key, { to }]) => [key, to]));
    const proportion = Easing.CUBIC(Math.max(0, now - start) / LIVE_CHANGE_DURATION);
    object = animateObject(from, Animate(original, to, LIVE_CHANGE_DURATION), proportion);
    for (const [key, change] of group) {
      change.shown = (object as unknown as Props)[key];
      change.shownDecimals = key === "value" ? getCountingDecimals(object as Text) : null;
    }
  }
  return object;
}

/** Whether any live value is changing, so that the slide needs drawing again. */
export function isLiveChangeRunning(): boolean {
  if (!liveValueRegistry.exists || typeof performance === "undefined") {
    return false;
  }
  return performance.now() - liveStore.changedAt < LIVE_CHANGE_DURATION;
}

function readSafely(value: unknown, data: LiveData): unknown {
  try {
    return (value as LiveValue<unknown>)[LIVE_VALUE](data);
  } catch (error) {
    console.error("A live value couldn't be read:", error);
    return undefined;
  }
}
