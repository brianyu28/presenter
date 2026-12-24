import type * as Three from "three";

import { Slide } from "../../types/Slide";
import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeScene } from "../objects/ThreeScene";
import { ThreeModules } from "../types/ThreeModules";
import { releaseMesh } from "../utils/createObject3D";
import type { ShadowView } from "./sceneLighting";

/** A scene that's set up to be drawn. */
export interface RenderableScene {
  readonly state: SceneState;
  /** The scene as it is in this draw, with its animations applied */
  readonly sceneObject: ThreeScene;
  readonly camera: Three.Camera;
  /** The size that it's drawn at, in pixels, which is bigger on sharper screens and in exports */
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

/** What's kept for each scene from one frame to the next. */
export interface SceneState {
  /** The scene as it was made, held weakly since a computed object can make one for every frame */
  readonly original: WeakRef<ThreeScene>;
  /** The scene's objects, which are put back in each time that it's set up */
  readonly scene: Three.Scene;
  /** The mesh that each object in the scene is for, for finding what's at a point */
  readonly meshByObject3D: Map<Three.Object3D, ThreeMesh>;
  /** Where its shadows are drawn, which only grows, so that their edges stay still */
  shadowView: ShadowView | null;
  /** What its objects were last set up for */
  latest: RenderableScene | null;
  /**
   * What it was last set up for on the slide itself, and how to set it up for that again. Thumbnails,
   * like the visual editor's list of slides, draw it smaller, and in other builds.
   */
  mainView: {
    readonly view: RenderableScene;
    readonly setUp: () => RenderableScene;
  } | null;
}

const sceneStateByObject = new WeakMap<ThreeScene, SceneState>();

/**
 * How many slides' scenes are kept, so that going back to one, or to the next one, is quick. Others
 * are freed, since a scene can use tens of megabytes on the GPU.
 */
const MAX_KEPT_SLIDES = 3;
/** A slide that was drawn this recently, in ms, is still shown, like in one of many presentations */
const SHOWN_DURATION = 1000;
/** The scenes on the slides that were drawn last, with the latest slide last */
const scenesBySlide = new Map<Slide, { scenes: Set<SceneState["original"]>; drawnAt: number }>();

let threeModules: ThreeModules | null = null;

/**
 * Draws every scene, since browsers only allow a limited number of WebGL contexts. Each scene is
 * copied to the slide's canvas right after it's drawn.
 */
let sharedRenderer: Three.WebGLRenderer | null = null;
let isRendererLost = false;

export function getThreeModules(): ThreeModules | null {
  return threeModules;
}

export function setThreeModules(modules: ThreeModules): void {
  threeModules = modules;
}

/** Returns what's kept for a scene, using the scene as it was made, before it's animated. */
export function getSceneState(THREE: typeof Three, originalScene: ThreeScene): SceneState {
  let state = sceneStateByObject.get(originalScene);
  if (state === undefined) {
    state = {
      original: new WeakRef(originalScene),
      scene: new THREE.Scene(),
      meshByObject3D: new Map(),
      shadowView: null,
      latest: null,
      mainView: null,
    };
    sceneStateByObject.set(originalScene, state);
  }
  return state;
}

/** Frees the scenes on slides that haven't been drawn lately, once one on another slide is drawn. */
export function keepScene(slide: Slide, { original }: SceneState): void {
  const scenes = scenesBySlide.get(slide)?.scenes ?? new Set();
  const now = performance.now();
  scenesBySlide.delete(slide);
  scenesBySlide.set(slide, { scenes: scenes.add(original), drawnAt: now });
  const [oldest] = scenesBySlide;
  if (
    oldest === undefined ||
    scenesBySlide.size <= MAX_KEPT_SLIDES ||
    now - oldest[1].drawnAt < SHOWN_DURATION
  ) {
    return;
  }
  scenesBySlide.delete(oldest[0]);
  const kept = new Set(Array.from(scenesBySlide.values()).flatMap(({ scenes }) => [...scenes]));
  const keptMeshes = new Set(Array.from(kept).flatMap((ref) => ref.deref()?.meshes ?? []));
  for (const ref of oldest[1].scenes) {
    const scene = ref.deref();
    if (scene !== undefined && !kept.has(ref)) {
      sceneStateByObject.delete(scene);
      scene.meshes.filter((mesh) => !keptMeshes.has(mesh)).forEach(releaseMesh);
    }
  }
}

/**
 * Returns a scene as it was last drawn on its slide, rather than as a thumbnail, setting it up for
 * that again if a thumbnail was drawn since. Returns null if it hasn't been drawn.
 */
export function getMainView(originalScene: ThreeScene): RenderableScene | null {
  const state = sceneStateByObject.get(originalScene);
  if (state === undefined) {
    return null;
  }
  const { latest, mainView } = state;
  if (mainView === null || latest === mainView.view) {
    return latest;
  }
  const view = mainView.setUp();
  state.mainView = { ...mainView, view };
  return view;
}

/**
 * Returns the renderer that draws every scene. It's made again if its WebGL context was lost, like
 * when the GPU runs out of memory or restarts, since everything on the GPU is gone then.
 */
export function getSharedRenderer(THREE: typeof Three): Three.WebGLRenderer {
  if (sharedRenderer !== null && (isRendererLost || sharedRenderer.getContext().isContextLost())) {
    sharedRenderer.dispose();
    sharedRenderer = null;
  }
  if (sharedRenderer === null) {
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.domElement.addEventListener("webglcontextlost", () => {
      if (sharedRenderer === renderer) {
        isRendererLost = true;
      }
    });
    sharedRenderer = renderer;
    isRendererLost = false;
  }
  return sharedRenderer;
}
