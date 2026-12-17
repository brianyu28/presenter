import type * as Three from "three";

import { BrowserCanvasObjectRendererArgs } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { CanvasContextType } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { createListeners } from "../../utils/core/createListeners";
import { getBoundingBox } from "../../utils/layout/getBoundingBox";
import type { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import type { ThreeScene } from "../objects/ThreeScene";
import { GLTFLoaderLike, ThreeModules } from "../types/ThreeModules";
import { ThreeSceneRenderer } from "../types/ThreeSceneRenderer";
import { colorToThreeHex } from "../utils/colorToThreeHex";
import { createCamera } from "../utils/createCamera";
import { applyMeshTransform, createObject3D } from "../utils/createObject3D";
import { loadThreeModules } from "../utils/loadThreeModules";
import { loadSceneModels } from "../utils/modelCache";
import {
  getMainView,
  getSceneState,
  getSharedRenderer,
  getThreeModules,
  RenderableScene,
  SceneState,
  setThreeModules,
} from "./renderedScenes";
import { getToneMapping, lightScene } from "./sceneLighting";

/** The largest size to draw a scene at, which WebGL supports everywhere. */
const MAXIMUM_PIXELS = 8192;

/** Where a scene was drawn in the shared renderer's canvas, in pixels. */
interface DrawnScene {
  readonly canvas: HTMLCanvasElement;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What three gives scenes once it has loaded. */
interface LoadedThree {
  readonly modules: ThreeModules;
  readonly loader: GLTFLoaderLike;
}

let loadingThree: Promise<LoadedThree> | null = null;
let failure: Error | null = null;
const loadByScene = new WeakMap<ThreeScene, Promise<void>>();
const { notify, subscribe } = createListeners();

/** Loads three the first time that a scene needs it. */
export function loadThree(): Promise<LoadedThree> {
  loadingThree ??= loadThreeModules().then(
    (modules) => {
      setThreeModules(modules);
      return { modules, loader: new modules.GLTFLoader() };
    },
    (error: Error) => {
      failure = error;
      throw error;
    },
  );
  return loadingThree;
}

/** Draws scenes with three, which is loaded the first time that a scene needs it. */
export const THREE_SCENE_RENDERER: ThreeSceneRenderer = {
  draw(args) {
    if (failure !== null) {
      return { status: "failed", error: failure };
    }

    // Scenes that are drawn before they're loaded, like ones added while editing, are drawn again
    const scene = getOriginalScene(args);
    if (!loadByScene.has(scene)) {
      THREE_SCENE_RENDERER.load(scene).then(notify, notify);
    }

    const modules = getThreeModules();
    if (modules === null) {
      return { status: "loading" };
    }
    drawThreeScene(modules, args);
    return { status: "ready" };
  },

  load(scene) {
    // Only browsers draw scenes, so elsewhere they're drawn with their fallback images
    if (typeof document === "undefined") {
      return Promise.resolve();
    }

    let loading = loadByScene.get(scene);
    if (loading === undefined) {
      loading = loadThree().then(({ loader }) => loadSceneModels(loader, scene));
      loadByScene.set(scene, loading);
    }
    return loading;
  },

  subscribe,
};

/**
 * Returns a canvas with a scene as it was last drawn on its slide, at the scene's own size, or null
 * if it hasn't been drawn.
 */
export function getRenderedThreeSceneCanvas(scene: ThreeScene): HTMLCanvasElement | null {
  const view = getMainView(scene);
  const modules = getThreeModules();
  if (view === null || modules === null) {
    return null;
  }

  const { width, height } = view.sceneObject;
  const drawn = drawScene(modules, view);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas
    .getContext("2d")
    ?.drawImage(drawn.canvas, drawn.x, drawn.y, drawn.width, drawn.height, 0, 0, width, height);
  return canvas;
}

/** Returns a scene as it was made, before it's animated, which is what's kept between frames. */
function getOriginalScene({
  object,
  originalObject,
}: BrowserCanvasObjectRendererArgs<ThreeScene>): ThreeScene {
  return originalObject.objectType === ThreeObjectType.SCENE
    ? (originalObject as ThreeScene)
    : object;
}

/** Draws a scene with three, then copies it to the slide. */
function drawThreeScene(
  modules: ThreeModules,
  args: BrowserCanvasObjectRendererArgs<ThreeScene>,
): void {
  const { ctx, object: sceneObject, opacity, renderScale } = args;
  if (ctx.type !== CanvasContextType.Browser) {
    return;
  }

  const targetOpacity = opacity * sceneObject.opacity;
  if (targetOpacity === 0 || sceneObject.width <= 0 || sceneObject.height <= 0) {
    return;
  }

  const originalScene = getOriginalScene(args);
  const state = getSceneState(modules.THREE, originalScene);
  const setUp = () => setUpScene(modules, state, originalScene, args);
  const view = setUp();
  // Thumbnails draw scenes smaller than their slides do, so they aren't what's picked or captured
  if (renderScale >= (state.mainView?.renderScale ?? 0)) {
    state.mainView = { renderScale, view, setUp };
  }
  const drawn = drawScene(modules, view);

  const boundingBox = getBoundingBox(
    Position({ x: sceneObject.x, y: sceneObject.y }),
    sceneObject.anchor,
    Size({ width: sceneObject.width, height: sceneObject.height }),
  );

  ctx.context.save();
  ctx.context.globalAlpha = targetOpacity;
  ctx.context.drawImage(
    drawn.canvas,
    drawn.x,
    drawn.y,
    drawn.width,
    drawn.height,
    boundingBox.origin.x,
    boundingBox.origin.y,
    boundingBox.size.width,
    boundingBox.size.height,
  );
  ctx.context.restore();
}

/** Puts a scene's objects in it, changed to match how they are in this draw. */
function setUpScene(
  { THREE, cloneModel }: ThreeModules,
  state: SceneState,
  originalScene: ThreeScene,
  args: BrowserCanvasObjectRendererArgs<ThreeScene>,
): RenderableScene {
  const { object: sceneObject, getCurrentObject, renderScale } = args;
  const { scene, meshByObject3D } = state;
  scene.clear();
  meshByObject3D.clear();
  for (const originalMesh of originalScene.meshes) {
    const currentMesh = getCurrentObject(originalMesh) as ThreeMesh | undefined;
    if (currentMesh === undefined || currentMesh.opacity === 0) {
      continue;
    }
    const object3d = createObject3D(THREE, cloneModel, currentMesh, originalMesh, args);
    if (object3d !== null) {
      applyMeshTransform(object3d, currentMesh);
      meshByObject3D.set(object3d, originalMesh);
      scene.add(object3d);
    }
  }

  // Drawn at the size that it'll be on screen, or in an export, so that it's sharp
  const pixelScale = Math.min(
    Math.max(renderScale, 0.01),
    MAXIMUM_PIXELS / Math.max(sceneObject.width, sceneObject.height),
  );
  const view: RenderableScene = {
    state,
    sceneObject,
    camera: createCamera(THREE, sceneObject),
    pixelWidth: Math.max(1, Math.round(sceneObject.width * pixelScale)),
    pixelHeight: Math.max(1, Math.round(sceneObject.height * pixelScale)),
  };
  state.latest = view;
  return view;
}

/**
 * Draws a scene with the shared renderer. Its canvas only grows, since resizing it is slow, so
 * smaller scenes are drawn in its bottom left corner.
 */
function drawScene(modules: ThreeModules, view: RenderableScene): DrawnScene {
  const { pixelWidth, pixelHeight, sceneObject } = view;
  const draw = (renderer: Three.WebGLRenderer): DrawnScene => {
    lightScene(modules, renderer, view);
    const canvas = renderer.domElement;
    if (canvas.width < pixelWidth || canvas.height < pixelHeight) {
      renderer.setSize(
        Math.max(canvas.width, pixelWidth),
        Math.max(canvas.height, pixelHeight),
        false,
      );
    }
    renderer.setViewport(0, 0, pixelWidth, pixelHeight);
    renderer.setScissor(0, 0, pixelWidth, pixelHeight);
    renderer.setScissorTest(true);
    renderer.toneMapping = getToneMapping(modules.THREE, sceneObject.toneMapping);
    renderer.toneMappingExposure = sceneObject.exposure;
    const { backgroundColor } = sceneObject;
    renderer.setClearColor(
      backgroundColor === null ? 0x000000 : colorToThreeHex(backgroundColor),
      backgroundColor === null ? 0 : getAlphaForColor(backgroundColor),
    );
    renderer.render(view.state.scene, view.camera);
    return {
      canvas,
      x: 0,
      y: canvas.height - pixelHeight,
      width: pixelWidth,
      height: pixelHeight,
    };
  };

  const renderer = getSharedRenderer(modules.THREE);
  const drawn = draw(renderer);
  // Nothing is drawn if the WebGL context is lost while drawing, so it's drawn again with a new one
  return renderer.getContext().isContextLost() ? draw(getSharedRenderer(modules.THREE)) : drawn;
}
