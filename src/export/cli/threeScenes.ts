import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import { ThreeScene } from "../../3d/objects/ThreeScene";
import { renderThreeSceneFallback } from "../../3d/renderers/renderThreeSceneFallback";
import { isComputedObject } from "../../computed/defineObject";
import { expandComputedObject } from "../../computed/expandComputedObject";
import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { Image } from "../../objects/Image";
import { renderImage } from "../../renderer/browser-canvas/objects/renderImage";
import {
  BrowserCanvasObjectRenderer,
  BrowserCanvasObjectRendererArgs,
} from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { UnifiedImage } from "../../renderer/browser-canvas/types/UnifiedImage";
import { Presentation } from "../../types/Presentation";
import { SlideObject } from "../../types/SlideObject";
import { getObjectChildren } from "../../utils/presentation/getObjectChildren";
import { getPresentationObjects } from "../../utils/presentation/getPresentationObjects";
import { getShownSlides } from "../../utils/presentation/getShownSlides";

type SceneArgs = BrowserCanvasObjectRendererArgs<ThreeScene>;

export function hasThreeScenes(presentation: Presentation): boolean {
  return getPresentationObjects(presentation).some(isThreeScene);
}

export function isThreeScene({ objectType }: SlideObject): boolean {
  return objectType === ThreeObjectType.SCENE;
}

/** Identifies a 3D scene as it appears in one build, the same way in Node.js and the browser. */
export function getSceneKey(presentation: Presentation, args: SceneArgs): string {
  const { buildIndex, originalObject, slide } = args;
  const sceneIndex = findScenes(slide.objects, args).indexOf(originalObject);
  return [getShownSlides(presentation).indexOf(slide), buildIndex, sceneIndex].join("-");
}

/** Returns the scenes among objects as they are now, including ones in what they contain or draw. */
function findScenes(objects: readonly SlideObject[], args: SceneArgs): SlideObject[] {
  return objects.flatMap((original) => {
    const object = args.getCurrentObject(original) ?? resolveLiveProps(original);
    if (isThreeScene(object)) {
      return [original];
    }
    try {
      const children = isComputedObject(object)
        ? expandComputedObject(original, object, args)
        : getObjectChildren(object);
      return findScenes(children, args);
    } catch {
      // Drawing the object reports what went wrong
      return [];
    }
  });
}

/** Returns a renderer that draws images of 3D scenes, or fallback images for any without one. */
export function createSceneImageRenderer(
  presentation: Presentation,
  imageBySceneKey: Record<string, UnifiedImage>,
): BrowserCanvasObjectRenderer<ThreeScene> {
  return (args) => {
    const sceneKey = getSceneKey(presentation, args);
    if (imageBySceneKey[sceneKey] === undefined) {
      renderThreeSceneFallback(args);
      return;
    }

    const { anchor, height, opacity, width, x, y } = args.object;
    renderImage({
      ...args,
      imageById: imageBySceneKey,
      object: Image({ anchor, height, imageId: sceneKey, opacity, width, x, y }),
    });
  };
}
