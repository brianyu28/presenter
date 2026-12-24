import { SlideObject } from "../../types/SlideObject";

/** Options for animating a list of objects. */
export interface StaggerParams {
  /**
   * How long after each object starts the next one does, in milliseconds. A negative one starts with
   * the last object.
   */
  readonly stagger?: number;
}

interface TimingParams {
  readonly block?: boolean;
  readonly delay?: number;
  readonly notes?: string | null;
}

/**
 * Creates an animation for an object, or one for each object in a list. Options can be only a
 * duration.
 */
export function animateEach<T extends SlideObject, P extends TimingParams, A>(
  target: T | readonly T[],
  params: (P & StaggerParams) | number,
  create: (object: T, params: P) => A,
): A | A[] {
  if (target === undefined || (Array.isArray(target) && target.includes(undefined))) {
    throw new Error("There's no object to animate. It could be past the end of a list.");
  }
  const { stagger = 0, ...rest } = typeof params === "number" ? { duration: params } : params;
  const shared = rest as unknown as P;
  if (!Array.isArray(target)) {
    return create(target as T, shared);
  }
  const objects: readonly T[] = stagger < 0 ? [...target].reverse() : target;
  return objects.map((object, index) =>
    create(object, {
      ...shared,
      delay: (shared.delay ?? 0) + index * Math.abs(stagger),
      // What comes next waits for the whole list
      ...(index < objects.length - 1 && { block: false }),
      // The list's notes are only said once
      ...(index > 0 && { notes: null }),
    }),
  );
}
