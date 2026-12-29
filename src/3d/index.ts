import { installPresenterThreeApi } from "./utils/installPresenterThreeApi";
import { installParentSpace } from "./utils/parentSpace";

export { ThreeBox } from "./objects/ThreeBox";
export { ThreeCameraType } from "./objects/ThreeCameraType";
export { type ThreeMesh } from "./objects/ThreeMesh";
export { ThreeModel } from "./objects/ThreeModel";
export { ThreeModelMaterial } from "./objects/ThreeModelMaterial";
export { ThreeModelMorph } from "./objects/ThreeModelMorph";
export { ThreeModelNode } from "./objects/ThreeModelNode";
export { type ThreeModelPath, type ThreeModelTarget } from "./objects/ThreeModelTarget";
export { ThreeObjectType } from "./objects/ThreeObjectType";
export { ThreePresenterGroup } from "./objects/ThreePresenterGroup";
export { ThreeScene, type ThreeSceneProps } from "./objects/ThreeScene";
export { ThreeSphere } from "./objects/ThreeSphere";
export { ThreeToneMapping } from "./objects/ThreeToneMapping";
export { THREE_POWERPOINT_FALLBACK_OBJECT_RENDERERS } from "./renderers/threePowerPointFallbackRenderers";
export { getRenderedThreeSceneCanvas, THREE_SCENE_RENDERER } from "./renderers/threeSceneRenderer";
export type { ThreeSceneRenderer } from "./types/ThreeSceneRenderer";
export {
  inspectThreeModel,
  logThreeModelParts,
  type ThreeModelInspection,
  type ThreeModelMaterialInfo,
  type ThreeModelNodeInfo,
} from "./utils/inspectThreeModel";
export { type PresenterThreeApi } from "./utils/installPresenterThreeApi";
export {
  installThreeSceneCaptureApi,
  type InstallThreeSceneCaptureApiOptions,
  type ThreeSceneCaptureOptions,
} from "./utils/installThreeSceneCaptureApi";
export { type ThreeObjectMeasurement, type ThreeScenePick } from "./utils/sceneQueries";

// Lets tools like the visual editor find this copy of Presenter.js 3D
installPresenterThreeApi();
// Keeps meshes where they are when they're given a new parent
installParentSpace();
