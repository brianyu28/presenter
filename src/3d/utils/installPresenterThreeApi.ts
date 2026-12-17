import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeModelNode } from "../objects/ThreeModelNode";
import { ThreeScene } from "../objects/ThreeScene";
import { loadThree } from "../renderers/threeSceneRenderer";
import { getLoadedModelAnimations, getLoadedModelScene } from "./modelCache";
import { inspectThreeModelScene, ThreeModelInspection } from "./modelInspection";
import {
  measureThreeObject,
  pickThreeScene,
  ThreeObjectMeasurement,
  ThreeScenePick,
} from "./sceneQueries";

/**
 * What tools like the visual editor need from 3D rendering, as `window.presenterThree`. They have
 * to use the presentation's own copy of Presenter.js to see its scenes.
 */
export interface PresenterThreeApi {
  /**
   * Finds what's at a point in a scene as it was last drawn on its slide, where the point is in the
   * slide's units from the scene's top left corner, or returns null if nothing is there.
   */
  readonly pickThreeScene: (scene: ThreeScene, x: number, y: number) => ThreeScenePick | null;
  /** Names of the animations in a model that's loaded, like ones made in Blender */
  readonly getModelClipNames: (src: string) => string[];
  /** The parts and materials in a model that's loaded, or null if it isn't */
  readonly inspectModel: (src: string) => ThreeModelInspection | null;
  /**
   * Measures a mesh in a scene, or a node in a model, as the scene was last drawn on its slide.
   * Returns null if it isn't in the scene, like when the model hasn't loaded.
   */
  readonly measureThreeObject: (
    scene: ThreeScene,
    mesh: ThreeMesh,
    node?: ThreeModelNode | null,
  ) => ThreeObjectMeasurement | null;
  /** Measures the box around a model in a .glb file, before it's in a scene */
  readonly measureModelFile: (data: ArrayBuffer) => Promise<{
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  }>;
}

declare global {
  interface Window {
    presenterThree?: PresenterThreeApi;
  }
}

/**
 * Installs `window.presenterThree`, for tools like the visual editor, when Presenter.js 3D is
 * imported. Three isn't loaded until a scene, or the API, needs it.
 */
export function installPresenterThreeApi(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.presenterThree = {
    pickThreeScene,
    getModelClipNames: (src) => getLoadedModelAnimations(src).map(({ name }) => name),
    inspectModel: (src) => {
      const model = getLoadedModelScene(src);
      return model === null ? null : inspectThreeModelScene(src, model);
    },
    measureThreeObject,
    measureModelFile: async (data) => {
      const {
        modules: { THREE },
        loader,
      } = await loadThree();
      return new Promise((resolve, reject) =>
        loader.parse(
          // The loader checks for an ArrayBuffer, which one from the editor's window isn't
          new Uint8Array(data).slice().buffer,
          "",
          ({ scene }) => {
            const box = new THREE.Box3().setFromObject(scene);
            resolve({ min: box.min.toArray(), max: box.max.toArray() });
          },
          reject,
        ),
      );
    },
  };
}
