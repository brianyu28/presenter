import { SlideObject } from "../../../types/SlideObject";
import { getOriginalObject } from "../../../utils/transition/copyObjects";

/** Which of a slide's objects something is, to find it again in the next frame or slide. */
export interface ObjectIdentity {
  /** The object on the slide, which is the one that drew this if a computed object did */
  readonly source: SlideObject;
  /** Which of the ones that a computed object drew it is */
  readonly index: number;
  readonly key: string | null;
}

export interface IdentifyArgs {
  readonly object: SlideObject;
  readonly originalObject: SlideObject;
  readonly drawnBy?: SlideObject | undefined;
}

/** Identifies the objects in a frame, in the order that they're drawn. */
export class FrameIdentities {
  /** How many each object has drawn in this frame */
  private readonly countBySource = new Map<SlideObject, number>();

  clear(): void {
    this.countBySource.clear();
  }

  add({ drawnBy, object, originalObject }: IdentifyArgs): ObjectIdentity {
    const source = getOriginalObject(drawnBy ?? originalObject);
    const index = this.countBySource.get(source) ?? 0;
    this.countBySource.set(source, index + 1);
    const key = object.key ?? (drawnBy?.key != null ? JSON.stringify([drawnBy.key, index]) : null);
    return { source, index, key };
  }
}

/** Whether something is a copy of what's leaving in a transition, rather than on the new slide. */
export function isLeavingCopy({ drawnBy, originalObject }: IdentifyArgs): boolean {
  const drawnObject = drawnBy ?? originalObject;
  return getOriginalObject(drawnObject) !== drawnObject;
}

/** Finds what showed an object before, or else one with the same key. */
export function findByIdentity<T extends { readonly identity: ObjectIdentity | null }>(
  candidates: readonly T[],
  { index, key, source }: ObjectIdentity,
): T | undefined {
  return (
    candidates.find(({ identity }) => identity?.source === source && identity.index === index) ??
    candidates.find(({ identity }) => key !== null && identity?.key === key)
  );
}
