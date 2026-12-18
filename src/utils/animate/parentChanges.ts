import { SlideObject } from "../../types/SlideObject";

/**
 * Moves an object into a new parent's space, so that it stays where it is: returns the properties
 * that do that, including `parent`, or null if it can't be worked out. `getObject` returns how any
 * object is at the moment that the parent changes.
 */
export type ParentChangeHandler = (
  object: SlideObject,
  parent: unknown,
  getObject: <T extends SlideObject>(object: T) => T | undefined,
) => Partial<SlideObject> | null;

const HANDLERS = Symbol.for("presenter.parentChangeHandlers");

/**
 * The handlers are kept on the page rather than in this module, because a page can load two copies
 * of Presenter.js: the visual editor, for one, bundles Presenter.js 3D apart from Presenter.js when
 * Presenter.js is linked. Handlers that 3D sets must still be found by the copy that animates.
 */
function getHandlers(): Map<string, ParentChangeHandler> {
  const page = globalThis as { [HANDLERS]?: Map<string, ParentChangeHandler> };
  return (page[HANDLERS] ??= new Map());
}

/**
 * Sets how objects of a type keep their place when an animation changes their `parent`, like 3D
 * meshes, whose position is measured from their parent.
 */
export function setParentChangeHandler(objectType: string, handler: ParentChangeHandler): void {
  getHandlers().set(objectType, handler);
}

export function getParentChangeHandler(objectType: string): ParentChangeHandler | null {
  return getHandlers().get(objectType) ?? null;
}
