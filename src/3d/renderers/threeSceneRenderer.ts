import type * as Three from "three";

import { resolveLiveProps } from "../../live/values/resolveLiveValues";
import { BrowserCanvasObjectRendererArgs } from "../../renderer/browser-canvas/types/BrowserCanvasObjectRenderer";
import { CanvasContextType } from "../../renderer/browser-canvas/types/UnifiedCanvasContext";
import { Position } from "../../types/Position";
import { Size } from "../../types/Size";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { createListeners } from "../../utils/core/createListeners";
import { getBoundingBox } from "../../utils/layout/getBoundingBox";
import type { ThreeMesh } from "../objects/ThreeMesh";
import type { ThreeModel } from "../objects/ThreeModel";
import type { ThreeModelNode } from "../objects/ThreeModelNode";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import type { ThreeScene } from "../objects/ThreeScene";
import { GLTFLoaderLike, ThreeModules } from "../types/ThreeModules";
import { ThreeSceneRenderer } from "../types/ThreeSceneRenderer";
import { findNodeObjects } from "../utils/applyModelOverrides";
import { colorToThreeHex } from "../utils/colorToThreeHex";
import { createCamera } from "../utils/createCamera";
import { applyMeshTransform, createObject3D } from "../utils/createObject3D";
import { loadThreeModules } from "../utils/loadThreeModules";
import { getLoadedModelCount, loadSceneModels } from "../utils/modelCache";
import { getNodeModel } from "../utils/modelNodes";
import { warnOnce } from "../utils/warnOnce";
import {
  getMainView,
  getSceneState,
  getSharedRenderer,
  getThreeModules,
  keepScene,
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
    void THREE_SCENE_RENDERER.load(getOriginalScene(args));

    const modules = getThreeModules();
    if (modules === null) {
      return { status: "loading" };
    }
    try {
      getSharedRenderer(modules.THREE);
    } catch (error) {
      // Without WebGL, scenes are drawn with their fallback images
      failure = error instanceof Error ? error : new Error(String(error));
      return { status: "failed", error: failure };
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
      const isThreeLoaded = getThreeModules() !== null;
      const modelCount = getLoadedModelCount();
      loading = loadThree().then(({ loader }) => loadSceneModels(loader, scene));
      loadByScene.set(scene, loading);
      // Scenes are drawn again once they're loaded, even if a slide stopped waiting for them. Those
      // that had everything already, like a copy in a transition, look the same.
      const notifyIfLoaded = () => {
        if (!isThreeLoaded || getLoadedModelCount() !== modelCount) {
          notify();
        }
      };
      loading.then(notifyIfLoaded, notifyIfLoaded);
    }
    return loading;
  },

  subscribe,
};

/**
 * Returns a canvas with a scene as it was last drawn on its slide, at the scene's own size times
 * `scale`, or null if it hasn't been drawn.
 */
export function getRenderedThreeSceneCanvas(
  scene: ThreeScene,
  scale: number = 1,
): HTMLCanvasElement | null {
  const view = getMainView(scene);
  const modules = getThreeModules();
  if (view === null || modules === null) {
    return null;
  }

  const width = view.sceneObject.width * scale;
  const height = view.sceneObject.height * scale;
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
  const { ctx, object: sceneObject, opacity } = args;
  if (ctx.type !== CanvasContextType.Browser) {
    return;
  }

  const targetOpacity = opacity * sceneObject.opacity;
  if (targetOpacity === 0 || sceneObject.width <= 0 || sceneObject.height <= 0) {
    return;
  }

  const originalScene = getOriginalScene(args);
  const state = getSceneState(modules.THREE, originalScene);
  const setUp = () => setUpScene(modules, state, args);
  const view = setUp();
  // Thumbnails aren't what's picked or captured
  if (!ctx.isPreview) {
    state.mainView = { view, setUp };
    keepScene(args.slide, state);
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
  modules: ThreeModules,
  state: SceneState,
  args: BrowserCanvasObjectRendererArgs<ThreeScene>,
): RenderableScene {
  const { object: sceneObject, renderScale } = args;
  const { scene, meshByObject3D } = state;
  // Meshes are taken out of their parents too, so that changing a model, like recoloring it, doesn't
  // change what's in it
  for (const object3d of meshByObject3D.keys()) {
    object3d.removeFromParent();
  }
  scene.clear();
  meshByObject3D.clear();

  const drawnByMesh = new Map<ThreeMesh, DrawnSceneMesh | null>();
  const visiting = new Set<ThreeMesh>();
  /** Draws a mesh after what it's in, or returns null if it isn't drawn. */
  const drawMesh = (originalMesh: ThreeMesh): DrawnSceneMesh | null => {
    if (drawnByMesh.has(originalMesh)) {
      return drawnByMesh.get(originalMesh)!;
    }
    if (visiting.has(originalMesh)) {
      warnOnce(
        "three-parent-cycle",
        "A 3D mesh is in itself, through its parents, so it isn't drawn.",
      );
      return null;
    }
    visiting.add(originalMesh);
    const drawn = drawMeshInParent(modules, originalMesh, args, drawMesh);
    visiting.delete(originalMesh);
    drawnByMesh.set(originalMesh, drawn);
    return drawn;
  };

  for (const originalMesh of sceneObject.meshes) {
    const drawn = drawMesh(originalMesh);
    if (drawn !== null) {
      meshByObject3D.set(drawn.object3d, originalMesh);
    }
  }
  // Meshes are put in their parents once every mesh has been changed, so that changes to a model's
  // parts and materials don't reach the meshes in it
  for (const drawn of drawnByMesh.values()) {
    if (drawn !== null) {
      (drawn.parent ?? scene).add(drawn.object3d);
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
    camera: createCamera(modules.THREE, sceneObject),
    pixelWidth: Math.max(1, Math.round(sceneObject.width * pixelScale)),
    pixelHeight: Math.max(1, Math.round(sceneObject.height * pixelScale)),
  };
  state.latest = view;
  return view;
}

/** A mesh that's drawn in a scene, and what it's drawn in. */
interface DrawnSceneMesh {
  readonly object3d: Three.Object3D;
  /** What it's in, or null if it's in the scene itself */
  readonly parent: Three.Object3D | null;
  /** How opaque it is, with what it's in */
  readonly opacity: number;
}

/** Returns the model in a scene that a node is in, or null if it isn't in any of them. */
function findNodeModel(
  node: ThreeModelNode,
  { getCurrentObject, object: scene }: BrowserCanvasObjectRendererArgs<ThreeScene>,
): ThreeMesh | null {
  const model = getNodeModel(node);
  if (model !== null && scene.meshes.includes(model)) {
    return model;
  }
  // Copies of models, like ones that are leaving in a transition, have nodes of their own
  const isInModel = (mesh: ThreeMesh) =>
    mesh.objectType === ThreeObjectType.MODEL &&
    ((getCurrentObject(mesh) ?? mesh) as ThreeModel).nodes.includes(node);
  return scene.meshes.find(isInModel) ?? null;
}

/**
 * Changes a mesh's object to match how it is now, inside what it's in, or returns null if it isn't
 * drawn: because it's hidden, or what it's in is, or what it's in isn't in the scene.
 */
function drawMeshInParent(
  modules: ThreeModules,
  originalMesh: ThreeMesh,
  args: BrowserCanvasObjectRendererArgs<ThreeScene>,
  drawMesh: (originalMesh: ThreeMesh) => DrawnSceneMesh | null,
): DrawnSceneMesh | null {
  // Meshes that a computed object makes aren't on the slide themselves
  const currentMesh =
    args.getCurrentObject(originalMesh) ??
    (args.drawnBy !== undefined ? resolveLiveProps(originalMesh) : undefined);
  if (currentMesh === undefined || currentMesh.opacity === 0) {
    return null;
  }

  let parent: DrawnSceneMesh | null = null;
  let parentObject: Three.Object3D | null = null;
  const { parent: parentTarget } = currentMesh;
  if (parentTarget !== null) {
    const isNode = parentTarget.objectType === ThreeObjectType.MODEL_NODE;
    const parentMesh = isNode
      ? findNodeModel(parentTarget as ThreeModelNode, args)
      : (parentTarget as ThreeMesh);
    if (parentMesh === null || !args.object.meshes.includes(parentMesh)) {
      warnOnce(
        `three-parent:${parentMesh?.objectType}`,
        "A 3D mesh's parent isn't in its scene, so the mesh isn't drawn.",
      );
      return null;
    }
    parent = drawMesh(parentMesh);
    if (parent === null) {
      return null;
    }
    parentObject = isNode
      ? (findNodeObjects(
          parent.object3d,
          args.getCurrentObject(parentTarget as ThreeModelNode) ?? (parentTarget as ThreeModelNode),
        )[0] ?? null)
      : parent.object3d;
    if (parentObject === null) {
      return null;
    }
  }

  // What's in a mesh fades with it, like objects in a group
  const opacity = currentMesh.opacity * (parent?.opacity ?? 1);
  const object3d = createObject3D(modules, { ...currentMesh, opacity }, originalMesh, args);
  if (object3d === null) {
    return null;
  }
  applyMeshTransform(object3d, currentMesh);
  return { object3d, parent: parentObject, opacity };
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
