import type * as Three from "three";

import { BrowserCanvasObjectRenderer } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { CanvasContextType } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Position } from "../../types/Position";
import { Presentation } from "../../types/Presentation";
import { Size } from "../../types/Size";
import { SlideObject } from "../../types/SlideObject";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { getBoundingBox } from "../../utils/layout/getBoundingBox";
import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import { ThreeScene } from "../objects/ThreeScene";
import { GLTFLoaderLike, ThreeModules } from "../types/ThreeModules";
import { colorToThreeHex } from "../utils/colorToThreeHex";
import { createCamera } from "../utils/createCamera";
import { applyMeshTransform, createObject3D } from "../utils/createObject3D";
import { loadThreeModules } from "../utils/loadThreeModules";
import { preloadThreeModels } from "../utils/modelCache";
import { disposeRendererOwnedResources } from "../utils/rendererOwnedResources";

/** A scene that's ready to draw with WebGL. */
interface RenderableScene {
  readonly scene: Three.Scene;
  readonly camera: Three.Camera;
  readonly clearColor: number;
  readonly clearAlpha: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Draws every scene, since browsers only allow a limited number of WebGL contexts. Each scene is
 * copied to the slide's canvas right after it's drawn.
 */
let sharedRenderer: Three.WebGLRenderer | null = null;

/** The most recent state of each scene, so that it can be drawn again when captured. */
const latestSceneByObject = new WeakMap<SlideObject, RenderableScene>();

export async function getThreeObjectRenderers(
  presentation: Presentation,
): Promise<Record<string, BrowserCanvasObjectRenderer<SlideObject>>> {
  const modules = await loadThreeModules();
  const loader: GLTFLoaderLike = new modules.GLTFLoader();
  await preloadThreeModels(loader, presentation);

  return {
    [ThreeObjectType.SCENE]: createRenderThreeScene(
      modules,
    ) as BrowserCanvasObjectRenderer<SlideObject>,
  };
}

/** Returns a canvas with the most recently rendered state of a scene, at the scene's own size. */
export function getRenderedThreeSceneCanvas(scene: ThreeScene): HTMLCanvasElement | null {
  const renderableScene = latestSceneByObject.get(scene);
  if (sharedRenderer === null || renderableScene === undefined) {
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = renderableScene.width;
  canvas.height = renderableScene.height;
  canvas.getContext("2d")?.drawImage(drawScene(sharedRenderer, renderableScene), 0, 0);
  disposeRendererOwnedResources(renderableScene.scene);
  return canvas;
}

function createRenderThreeScene({
  THREE,
  cloneModel,
}: ThreeModules): BrowserCanvasObjectRenderer<ThreeScene> {
  return (args) => {
    const { ctx, object: sceneObject, opacity, originalObject, getCurrentObject } = args;

    if (ctx.type !== CanvasContextType.Browser) {
      return;
    }

    const targetOpacity = opacity * sceneObject.opacity;
    if (targetOpacity === 0 || sceneObject.width <= 0 || sceneObject.height <= 0) {
      return;
    }

    const scene = new THREE.Scene();
    addLights(THREE, scene, sceneObject);

    const originalScene =
      originalObject.objectType === ThreeObjectType.SCENE
        ? (originalObject as ThreeScene)
        : sceneObject;

    for (const originalMesh of originalScene.meshes) {
      const currentMesh = getCurrentObject(originalMesh) as ThreeMesh | undefined;
      if (currentMesh === undefined || currentMesh.opacity === 0) {
        continue;
      }
      const object3d = createObject3D(THREE, cloneModel, currentMesh, originalMesh, args);
      if (object3d !== null) {
        applyMeshTransform(object3d, currentMesh);
        scene.add(object3d);
      }
    }

    const { backgroundColor } = sceneObject;
    const renderableScene: RenderableScene = {
      scene,
      camera: createCamera(THREE, sceneObject),
      clearColor: backgroundColor === null ? 0x000000 : colorToThreeHex(backgroundColor),
      clearAlpha: backgroundColor === null ? 0 : getAlphaForColor(backgroundColor),
      width: sceneObject.width,
      height: sceneObject.height,
    };

    sharedRenderer ??= new THREE.WebGLRenderer({ alpha: true, antialias: true });
    const sceneCanvas = drawScene(sharedRenderer, renderableScene);

    const boundingBox = getBoundingBox(
      Position({ x: sceneObject.x, y: sceneObject.y }),
      sceneObject.anchor,
      Size({ width: sceneObject.width, height: sceneObject.height }),
    );

    ctx.context.save();
    ctx.context.globalAlpha = targetOpacity;
    ctx.context.drawImage(
      sceneCanvas,
      boundingBox.origin.x,
      boundingBox.origin.y,
      boundingBox.size.width,
      boundingBox.size.height,
    );
    ctx.context.restore();

    // Dispose of the previous frame only once this one is drawn, so that shaders they have in
    // common don't need to be compiled again
    const previousScene = latestSceneByObject.get(originalScene);
    latestSceneByObject.set(originalScene, renderableScene);
    if (previousScene !== undefined) {
      disposeRendererOwnedResources(previousScene.scene);
    }
  };
}

function drawScene(
  renderer: Three.WebGLRenderer,
  { scene, camera, clearColor, clearAlpha, width, height }: RenderableScene,
): HTMLCanvasElement {
  // Resizing reallocates the renderer's buffers, so only do it when needed
  const canvas = renderer.domElement;
  if (canvas.width !== Math.floor(width) || canvas.height !== Math.floor(height)) {
    renderer.setSize(width, height, false);
  }
  renderer.setClearColor(clearColor, clearAlpha);
  renderer.render(scene, camera);
  return canvas;
}

function addLights(THREE: typeof Three, scene: Three.Scene, sceneObject: ThreeScene): void {
  const ambient = new THREE.AmbientLight(
    colorToThreeHex(sceneObject.ambientLightColor),
    sceneObject.ambientLightIntensity,
  );
  scene.add(ambient);

  const directional = new THREE.DirectionalLight(
    colorToThreeHex(sceneObject.directionalLightColor),
    sceneObject.directionalLightIntensity,
  );
  directional.position.set(
    sceneObject.directionalLightX,
    sceneObject.directionalLightY,
    sceneObject.directionalLightZ,
  );
  scene.add(directional);
}
