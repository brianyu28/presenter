import { resolveLiveProps } from "../live/values/resolveLiveValues";
import type { Text } from "../objects/Text";
import { UnifiedCanvasContext } from "../renderer/browser-canvas/types/UnifiedCanvasContext";
import type { UnifiedImage } from "../renderer/browser-canvas/types/UnifiedImage";
import { getPhraseBounds } from "../text/getPhraseBounds";
import { getTextBox } from "../text/getTextBox";
import { Anchor } from "../types/Anchor";
import type { BoundingBox } from "../types/BoundingBox";
import { Position } from "../types/Position";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { Affine, IDENTITY, multiply, transformBox, transformPoint } from "../utils/layout/affine";
import { getAnchorPoint } from "../utils/layout/getBoundingBox";
import { getObjectBounds } from "../utils/layout/getObjectBounds";
import { getUnion } from "../utils/layout/getUnion";
import { getObjectPlace } from "../utils/objects/objectKinds";
import { variableStore, VariableValues } from "../variables/variableStore";
import {
  ComputedObject,
  ComputedObjectContext,
  getObjectDefinition,
  PhraseBounds,
} from "./defineObject";
import { getDrawingVersion } from "./drawingVersion";
import { getSettledObject, getSides, separateTransitions } from "./transitions";

/** What's needed to draw computed objects, which comes from whatever is drawing the slide. */
export interface ExpandOptions {
  readonly ctx: UnifiedCanvasContext;
  /** The image files that have loaded, for measuring images. */
  readonly imageById: Readonly<Record<string, UnifiedImage>>;
  readonly slideSize: Size;
  /**
   * Whether to measure objects as if they aren't rotated or skewed, for laying them out, so that
   * rotating one doesn't move the others.
   */
  readonly ignoresRotation?: boolean;
  /** Returns how an object on the slide is now, or `undefined` for objects that aren't on it. */
  readonly getCurrentObject: <T extends SlideObject>(object: T) => T | undefined;
  /**
   * Returns how to go from the coordinates that an object is in to those that another one is in.
   * Without this, they're taken to be the same.
   */
  readonly getTransform?:
    ((object: SlideObject, relativeTo: SlideObject) => Affine | null) | undefined;
  /** Moves the boxes around a phrase to where the text is drawn, if that isn't where it's measured. */
  readonly movePhraseBounds?: (bounds: BoundingBox[], text: Text) => BoundingBox[];
}

interface Expansion {
  /** The object's state that `draw` was given */
  readonly state: SlideObject;
  /** Objects that `draw` looked at, and how they were, or `undefined` for ones not on the slide */
  readonly dependencies: ReadonlyMap<SlideObject, SlideObject | undefined>;
  /** Variables that `draw` looked at itself, and what they were */
  readonly variables: VariableValues;
  readonly objects: SlideObject[];
  readonly version: number;
}

interface MemoEntry {
  readonly deps: readonly unknown[];
  readonly value: unknown;
}

/** How many results `memo` keeps for each key, such as for each change of code in a build. */
const MEMO_ENTRIES_PER_KEY = 8;

/** Objects that are measuring what they're around */
const surrounding = new Set<SlideObject>();

const expansions = new WeakMap<SlideObject, Expansion>();
const memos = new WeakMap<
  SlideObject,
  { readonly version: number; readonly entries: Map<string, MemoEntry[]> }
>();

/**
 * Returns the objects to draw for a computed object as it is now. Reuses the last result while the
 * object, and the objects that its `draw` looked at, are unchanged.
 */
export function expandComputedObject(
  originalObject: SlideObject,
  object: ComputedObject<object>,
  options: ExpandOptions,
): SlideObject[] {
  const previous = expansions.get(originalObject);
  if (previous !== undefined && isUnchanged(previous, object, options)) {
    return previous.objects;
  }

  const dependencies = new Map<SlideObject, SlideObject | undefined>();
  const { props, transitions } = separateTransitions(object);
  const memo = getMemo(originalObject);
  // Where text is depends on every group that it's in, so what's drawn there is always made anew
  let isReusable = true;

  // How an object is now, including any transitions, noting that `draw` depends on it
  const getState = <T extends SlideObject>(other: T): T => {
    const state = options.getCurrentObject(other);
    dependencies.set(other, state);
    if (state !== undefined) {
      return state;
    }
    const resolved = resolveLiveProps(other);
    isReusable &&= resolved === other;
    return resolved;
  };

  // How to go from the coordinates that another object is in to those that this one is in
  const getTransform = (other: SlideObject): Affine | null =>
    options.getTransform === undefined ? IDENTITY : options.getTransform(other, originalObject);

  const ctx: ComputedObjectContext<object> = {
    slideSize: options.slideSize,
    transition: (key) => (transitions.get(key as string) as never) ?? null,
    layouts: (keys, getLayout) =>
      getSides(props, transitions, keys).map(({ value, weight }) => ({
        value: getLayout(value),
        weight,
      })),
    measureText: (text) => getTextBox(text, options.ctx).bounds.size,
    boundsOf: (other) =>
      getObjectBounds(
        getState(other),
        { ...options, getCurrentObject: getState, ignoresRotation: true },
        other,
      ),
    boundsAround: (others) => {
      isReusable = false;
      // An object can be in a group that it's around, which is measured without it
      if (surrounding.has(originalObject)) {
        return null;
      }
      surrounding.add(originalObject);
      try {
        return getUnion(
          [others].flat().map((other) => {
            const bounds = getObjectBounds(
              getState(other),
              { ...options, getCurrentObject: getState },
              other,
            );
            const transform = getTransform(other);
            return bounds && transform && transformBox(transform, bounds);
          }),
        );
      } finally {
        surrounding.delete(originalObject);
      }
    },
    boundsOfPhrase: (text, target = null) => {
      isReusable = false;
      const state = getState(text);
      const measured = getPhraseBounds(state, target, options.ctx);
      const bounds = options.movePhraseBounds?.(measured, state) ?? measured;
      const place = getObjectPlace(state, options, text);
      const transform = getTransform(text);
      return transform === null
        ? []
        : bounds.map((box) => turnBox(multiply(transform, place.transform), box));
    },
    stateOf: (other) => getSettledObject(getState(other)),
    memo: <T>(key: string, deps: readonly unknown[], calculate: () => T): T => {
      const entries = memo.get(key) ?? [];
      const entry = entries.find((candidate) => areSame(candidate.deps, deps));
      if (entry !== undefined) {
        return entry.value as T;
      }
      const value = calculate();
      memo.set(key, [{ deps, value }, ...entries].slice(0, MEMO_ENTRIES_PER_KEY));
      return value;
    },
  };

  const { value: objects, reads: variables } = variableStore.track(() =>
    getObjectDefinition(object).draw(props, ctx),
  );
  if (isReusable) {
    expansions.set(originalObject, {
      state: object,
      dependencies,
      variables,
      objects,
      version: getDrawingVersion(),
    });
  }
  return objects;
}

function isUnchanged(
  expansion: Expansion,
  object: SlideObject,
  { getCurrentObject }: ExpandOptions,
): boolean {
  if (
    expansion.version !== getDrawingVersion() ||
    !isShallowEqual(expansion.state, object) ||
    !variableStore.areCurrent(expansion.variables)
  ) {
    return false;
  }
  for (const [dependency, state] of expansion.dependencies) {
    const current = getCurrentObject(dependency);
    if (current !== state && !(current && state && isShallowEqual(state, current))) {
      return false;
    }
  }
  return true;
}

function getMemo(object: SlideObject): Map<string, MemoEntry[]> {
  const version = getDrawingVersion();
  let memo = memos.get(object);
  if (memo === undefined || memo.version !== version) {
    memo = { version, entries: new Map() };
    memos.set(object, memo);
  }
  return memo.entries;
}

function isShallowEqual(a: object, b: object): boolean {
  if (a === b) {
    return true;
  }
  const aKeys = Reflect.ownKeys(a);
  if (aKeys.length !== Reflect.ownKeys(b).length) {
    return false;
  }
  return aKeys.every(
    (key) => (a as Record<PropertyKey, unknown>)[key] === (b as Record<PropertyKey, unknown>)[key],
  );
}

function areSame(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

/** Returns a box in different coordinates, turned as it is there, rather than the box around it. */
function turnBox(transform: Affine, box: BoundingBox): PhraseBounds {
  const [a, b, c, d] = transform;
  const [across, down] = [Math.hypot(a, b), Math.hypot(c, d)];
  const size = Size({ width: box.size.width * across, height: box.size.height * down });
  const center = transformPoint(transform, getAnchorPoint(box, Anchor.CENTER));
  return {
    origin: Position({ x: center.x - size.width / 2, y: center.y - size.height / 2 }),
    size,
    rotation: (Math.atan2(b, a) * 180) / Math.PI,
  };
}
