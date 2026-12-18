import { installPresenterThreeApi } from "./utils/installPresenterThreeApi";
import { installParentSpace } from "./utils/parentSpace";

export { ThreeBox, type ThreeBox as ThreeBoxObject } from "./objects/ThreeBox";
export { ThreeCameraType } from "./objects/ThreeCameraType";
export { type ThreeMesh } from "./objects/ThreeMesh";
export { ThreeModel, type ThreeModel as ThreeModelObject } from "./objects/ThreeModel";
export {
  ThreeModelMaterial,
  type ThreeModelMaterial as ThreeModelMaterialObject,
} from "./objects/ThreeModelMaterial";
export {
  ThreeModelMorph,
  type ThreeModelMorph as ThreeModelMorphObject,
} from "./objects/ThreeModelMorph";
export {
  ThreeModelNode,
  type ThreeModelNode as ThreeModelNodeObject,
} from "./objects/ThreeModelNode";
export { type ThreeModelPath, type ThreeModelTarget } from "./objects/ThreeModelTarget";
export { ThreeObjectType } from "./objects/ThreeObjectType";
export {
  ThreePresenterGroup,
  type ThreePresenterGroup as ThreePresenterGroupObject,
} from "./objects/ThreePresenterGroup";
export {
  ThreeScene,
  type ThreeScene as ThreeSceneObject,
  type ThreeSceneProps,
} from "./objects/ThreeScene";
export { ThreeSphere, type ThreeSphere as ThreeSphereObject } from "./objects/ThreeSphere";
export { ThreeToneMapping } from "./objects/ThreeToneMapping";
export { getThreeObjectRenderers } from "./renderers/getThreeObjectRenderers";
export { renderThreeSceneFallback } from "./renderers/renderThreeSceneFallback";
export { renderThreeScenePowerPointFallback } from "./renderers/renderThreeScenePowerPointFallback";
export {
  THREE_FALLBACK_OBJECT_RENDERERS,
  THREE_POWERPOINT_FALLBACK_OBJECT_RENDERERS,
} from "./renderers/threeFallbackRenderers";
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
