import { isComputedObject, OBJECT_DEFINITION } from "../../computed/defineObject";
import { isLiveValue } from "../../live/values/LiveValue";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { SlideObject } from "../../types/SlideObject";
import { isSlideObject } from "./copyObjects";

/** Properties that don't change how an object looks. */
export const UNSEEN_KEYS: ReadonlySet<string> = new Set([
  ...["description", "key", "link", "onClick", "onDrag"],
]);

/** Whether an object on the old slide was matched with one on the new slide. */
export type IsMatched = (from: SlideObject, to: SlideObject) => boolean;

/** Whether two objects look exactly the same, counting objects that are matched as the same. */
export function areObjectsAlike(from: SlideObject, to: SlideObject, isMatched: IsMatched): boolean {
  return new Comparison(isMatched).areObjectsAlike(from, to);
}

/**
 * Whether two values of a property are the same, counting objects that are matched as the same.
 * Different functions never are, since they can use different values even if they're written alike.
 */
export function areValuesAlike(from: unknown, to: unknown, isMatched: IsMatched): boolean {
  return new Comparison(isMatched, false).areAlike(from, to);
}

class Comparison {
  /** Pairs that are already being compared, since objects can refer to each other */
  private readonly visited = new Map<object, Set<object>>();

  constructor(
    private readonly isMatched: IsMatched,
    /** Whether functions that are written the same way are alike */
    private readonly comparesSource: boolean = true,
  ) {}

  areObjectsAlike(from: SlideObject, to: SlideObject): boolean {
    if (from === to || this.isMatched(from, to)) {
      return true;
    }
    if (from.objectType !== to.objectType || getDefinition(from) !== getDefinition(to)) {
      return false;
    }
    return this.arePropsAlike(from, to, UNSEEN_KEYS);
  }

  areAlike(from: unknown, to: unknown): boolean {
    if (from === to || Object.is(from, to)) {
      return true;
    }
    if (typeof from === "function" && typeof to === "function") {
      return this.comparesSource && areFunctionsAlike(from, to);
    }
    if (typeof from !== "object" || typeof to !== "object" || from === null || to === null) {
      return false;
    }
    if (isLiveValue(from) || isLiveValue(to)) {
      const resolved = resolveLiveProps({ from, to } as { from: unknown; to: unknown });
      return !isLiveValue(resolved.from) && this.areAlike(resolved.from, resolved.to);
    }
    if (isSlideObject(from) && isSlideObject(to)) {
      return this.areObjectsAlike(from, to);
    }
    if (Array.isArray(from) && Array.isArray(to)) {
      return (
        from.length === to.length && from.every((item, index) => this.areAlike(item, to[index]))
      );
    }
    return isPlainObject(from) && isPlainObject(to) && this.arePropsAlike(from, to);
  }

  private arePropsAlike(from: object, to: object, ignored?: ReadonlySet<string>): boolean {
    const compared = this.visited.get(from) ?? new Set();
    if (compared.has(to)) {
      return true;
    }
    this.visited.set(from, compared.add(to));

    const fromProps = from as Record<string, unknown>;
    const toProps = to as Record<string, unknown>;
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (!ignored?.has(key) && !this.areAlike(fromProps[key], toProps[key])) {
        return false;
      }
    }
    return true;
  }
}

/** Functions that are written the same way, like a chart's `format` in a slide template. */
function areFunctionsAlike(from: object, to: object): boolean {
  const source = String(from);
  return source === String(to) && !source.includes("[native code]");
}

function getDefinition(object: SlideObject): unknown {
  return isComputedObject(object) ? object[OBJECT_DEFINITION] : null;
}

function isPlainObject(value: object): boolean {
  return Object.getPrototypeOf(value) === Object.prototype;
}
