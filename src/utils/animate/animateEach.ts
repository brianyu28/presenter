import { SlideObject } from "../../types/SlideObject";

/** Options for animating a list of objects. */
export interface StaggerParams {
  /** How long after each object starts the next one does, in milliseconds. */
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
  const { stagger = 0, ...rest } = typeof params === "number" ? { duration: params } : params;
  const shared = rest as unknown as P;
  if (!Array.isArray(target)) {
    return create(target as T, shared);
  }
  return (target as readonly T[]).map((object, index) =>
    create(object, {
      ...shared,
      delay: (shared.delay ?? 0) + index * stagger,
      // What comes next waits for the whole list, and the list's notes are only said once
      ...(index < target.length - 1 && { block: false }),
      ...(index > 0 && { notes: null }),
    }),
  );
}
