import { ObjectLoader } from "../../types/ObjectLoader";
import { Presentation } from "../../types/Presentation";
import { getObjectKind, ObjectLoad } from "../objects/objectKinds";
import { getPresentationObjects } from "./getPresentationObjects";

/** Returns what's needed to load every state of every object in a presentation. */
function getObjectLoads(presentation: Presentation): ObjectLoad[] {
  return Array.from(getPresentationObjects(presentation)).flatMap(
    (object) => getObjectKind(object)?.getLoad?.(object) ?? [],
  );
}

/** Returns the loaders that a presentation's objects use, such as for equations and 3D scenes. */
export function getObjectLoaders(presentation: Presentation): Set<ObjectLoader> {
  return new Set(getObjectLoads(presentation).map(({ loader }) => loader));
}

/**
 * Loads what every object in a presentation needs, so that they're ready to draw. Rejects if a
 * loader can't load, such as when MathJax or three isn't installed.
 */
export async function prepareObjects(presentation: Presentation): Promise<void> {
  await Promise.all(getObjectLoads(presentation).map(({ load }) => load()));
}
