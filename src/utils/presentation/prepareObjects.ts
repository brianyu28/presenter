import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import type { ThreeScene } from "../../3d/objects/ThreeScene";
import { getObjectDefinition, isComputedObject } from "../../computed/defineObject";
import type { Equation } from "../../equation/Equation";
import { ObjectLoader } from "../../types/ObjectLoader";
import { ObjectType } from "../../types/ObjectType";
import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { getPresentationObjects } from "./getPresentationObjects";

interface ObjectLoad {
  readonly loader: ObjectLoader;
  readonly load: () => Promise<unknown>;
}

/** Returns what an object needs to load before it can be drawn, or null if it's ready already. */
function getObjectLoad(object: SlideObject): ObjectLoad | null {
  switch (object.objectType) {
    case ObjectType.EQUATION: {
      const { typesetter, latex, display } = object as Equation;
      return { loader: typesetter, load: () => typesetter.load(latex, display) };
    }
    case ThreeObjectType.SCENE: {
      const scene = object as ThreeScene;
      return { loader: scene.renderer, load: () => scene.renderer.load(scene) };
    }
    default: {
      const loader = isComputedObject(object) ? getObjectDefinition(object).loader : undefined;
      return loader === undefined ? null : { loader, load: () => loader.load() };
    }
  }
}

/** Returns what's needed to load every state of every object in a presentation. */
function getObjectLoads(presentation: Presentation): ObjectLoad[] {
  return Array.from(getPresentationObjects(presentation)).flatMap(
    (object) => getObjectLoad(object) ?? [],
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
