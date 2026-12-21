import { Animate } from "../../types/Animate";
import { Easing } from "../../types/Easing";
import { SlideObject } from "../../types/SlideObject";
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

function read(object: object, keys: readonly string[], data: LiveData): Props {
  return Object.fromEntries(
    keys.map((key) => [key, readSafely((object as Props)[key] as LiveValue<unknown>, data)]),
  );
}

/** Returns an object with its live values read, or the object itself if it has none. */
export function resolveLiveProps<T extends object>(object: T): T {
  const keys = getLiveKeys(object);
  return keys === null ? object : { ...object, ...read(object, keys, liveStore.data()) };
}

/** Returns the live values among an object's properties, to put back after resolving them. */
export function getLiveProps(object: object): Props | null {
  const keys = getLiveKeys(object);
  return keys === null ? null : pick(object, keys);
}

interface LiveTransition {
  /** The live store's version that `to` was read at. */
  version: number;
  start: number;
  from: Props;
  to: Props;
  /** What was last drawn, to change from smoothly if the data changes again partway. */
  shown: Props;
}

const transitions = new WeakMap<SlideObject, LiveTransition>();

/**
 * Reads the live values in a slide's object state, as the last step of finding how a slide looks.
 * When live data changes, objects animate from what they showed to the new values.
 */
export function resolveObjectState(
  objectState: Map<SlideObject, SlideObject>,
  animateObject: (
    object: SlideObject,
    animation: Animate<SlideObject>,
    proportion: number,
  ) => SlideObject,
): void {
  if (!liveValueRegistry.exists) {
    return;
  }
  const data = liveStore.data();
  const now = typeof performance === "undefined" ? 0 : performance.now();

  for (const [original, state] of objectState) {
    const keys = getLiveKeys(state);
    if (keys === null) {
      continue;
    }
    const target = read(state, keys, data);

    let transition = transitions.get(original);
    if (transition === undefined || !haveSameKeys(transition.to, target)) {
      transition = {
        version: liveStore.version,
        start: -Infinity,
        from: target,
        to: target,
        shown: target,
      };
      transitions.set(original, transition);
    } else if (transition.version !== liveStore.version) {
      if (!shallowEqual(transition.to, target)) {
        transition.from = transition.shown;
        transition.to = target;
        transition.start = liveStore.changedAt;
      }
      transition.version = liveStore.version;
    }

    const elapsed = now - transition.start;
    if (elapsed >= LIVE_CHANGE_DURATION || shallowEqual(transition.from, transition.to)) {
      transition.shown = transition.to;
      objectState.set(original, { ...state, ...transition.to } as SlideObject);
      continue;
    }

    const proportion = Easing.CUBIC(Math.max(0, elapsed) / LIVE_CHANGE_DURATION);
    const animated = animateObject(
      { ...state, ...transition.from } as SlideObject,
      Animate(original, transition.to as Partial<SlideObject>, LIVE_CHANGE_DURATION),
      proportion,
    );
    transition.shown = pick(animated, keys);
    objectState.set(original, animated);
  }
}

/** Whether any live value is changing, so that the slide needs drawing again. */
export function isLiveChangeRunning(): boolean {
  if (!liveValueRegistry.exists || typeof performance === "undefined") {
    return false;
  }
  return performance.now() - liveStore.changedAt < LIVE_CHANGE_DURATION;
}

function readSafely(value: LiveValue<unknown>, data: LiveData): unknown {
  try {
    return value[LIVE_VALUE](data);
  } catch (error) {
    console.error("A live value couldn't be read:", error);
    return undefined;
  }
}

function haveSameKeys(a: Props, b: Props): boolean {
  const aKeys = Object.keys(a);
  return aKeys.length === Object.keys(b).length && aKeys.every((key) => key in b);
}

function shallowEqual(a: Props, b: Props): boolean {
  for (const key in b) {
    if (!Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
}
