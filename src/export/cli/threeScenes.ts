import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import { ThreeScene } from "../../3d/objects/ThreeScene";
import { renderThreeSceneFallback } from "../../3d/renderers/renderThreeSceneFallback";
import { Image } from "../../objects/Image";
import { renderImage } from "../../renderer/browser-canvas/objects/renderImage";
import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { UnifiedImage } from "../../renderer/browser-canvas/types/UnifiedImage";
import { Presentation } from "../../types/Presentation";
import { Slide } from "../../types/Slide";
import { SlideObject } from "../../types/SlideObject";
import { getInitialObjectState } from "../../utils/presentation/getObjectState";

/** Returns the 3D scenes on a slide, including those inside of groups. */
export function getThreeScenes(slide: Slide): SlideObject[] {
  return Array.from(getInitialObjectState(slide).keys()).filter(
    ({ objectType }) => objectType === ThreeObjectType.SCENE,
  );
}

export function hasThreeScenes({ slides }: Presentation): boolean {
  return slides.some((slide) => getThreeScenes(slide).length > 0);
}

/** Identifies a 3D scene as it appears in one build, the same way in Node.js and the browser. */
export function getSceneKey(
  { slides }: Presentation,
  slide: Slide,
  buildIndex: number,
  scene: SlideObject,
): string {
  return [slides.indexOf(slide), buildIndex, getThreeScenes(slide).indexOf(scene)].join("-");
}

/** Returns a renderer that draws images of 3D scenes, or fallback images for any without one. */
export function createSceneImageRenderer(
  presentation: Presentation,
  imageBySceneKey: Record<string, UnifiedImage>,
): BrowserCanvasObjectRenderer<ThreeScene> {
  return (args) => {
    const { buildIndex, object: scene, originalObject, slide } = args;
    const sceneKey = getSceneKey(presentation, slide, buildIndex, originalObject);
    if (imageBySceneKey[sceneKey] === undefined) {
      renderThreeSceneFallback(args);
      return;
    }

    const { anchor, height, opacity, width, x, y } = scene;
    renderImage({
      ...args,
      imageById: imageBySceneKey,
      object: Image({ anchor, height, imageId: sceneKey, opacity, width, x, y }),
    });
  };
}
