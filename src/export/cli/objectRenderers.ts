import { ThreeObjectType } from "../../3d/objects/ThreeObjectType";
import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { ImageType, UnifiedImage } from "../../renderer/browser-canvas/types/UnifiedImage";
import { getSkiaCanvas } from "../utils/exportPackages";
import { findBrowser } from "./findBrowser";
import { renderInBrowser } from "./renderInBrowser";
import { createSceneImageRenderer, hasThreeScenes } from "./threeScenes";
import { Project } from "./types";

/**
 * Returns renderers for custom objects and 3D scenes. Scenes are first drawn in the browser, if
 * there is one, or otherwise use their fallback images.
 */
export async function getObjectRenderers(
  project: Project,
  browserPath: string | null,
  resolution: number = 1,
): Promise<Record<string, BrowserCanvasObjectRenderer<any>>> {
  const imageBySceneKey: Record<string, UnifiedImage> = {};

  if (browserPath !== null) {
    const { loadImage } = getSkiaCanvas();
    await renderInBrowser(project, {
      browserPath,
      // Smaller exports shrink the images, which looks better than drawing small ones
      task: { type: "scenes", resolution: Math.max(1, resolution) },
      onImage: async (sceneKey, data) => {
        const image = (await loadImage(data)) as unknown as HTMLImageElement;
        imageBySceneKey[sceneKey] = { type: ImageType.Node, image };
      },
    });
  }

  return {
    [ThreeObjectType.SCENE]: createSceneImageRenderer(project.presentation, imageBySceneKey),
    ...project.config.objectRenderers,
  };
}

/**
 * Returns the path to a browser if one is needed for 3D scenes, or null to export without one. If
 * one is needed but can't be found, this warns that fallback images are used instead.
 */
export function getBrowserForScenes({ config, presentation }: Project): string | null {
  const hasSceneRenderer = config.objectRenderers?.[ThreeObjectType.SCENE] !== undefined;
  if (hasSceneRenderer || !hasThreeScenes(presentation)) {
    return null;
  }

  const browserPath = findBrowser();
  if (browserPath === null) {
    console.warn(
      "Exporting 3D scenes requires Chrome, so any fallback images will be used instead. " +
        "If Chrome is installed, set CHROME_PATH to its location.",
    );
  }
  return browserPath;
}
