import { importOptionalPackage } from "../../utils/core/importOptionalPackage";
import { ThreeModules } from "../types/ThreeModules";

const MISSING_THREE_MESSAGE =
  "Presenter.js 3D scenes need three. Install it with: npm install three";

export function loadThreeModules(): Promise<ThreeModules> {
  return importOptionalPackage(
    MISSING_THREE_MESSAGE,
    async () => {
      const [THREE, loaderModule, skeletonModule, environmentModule, roundedBoxModule] =
        await Promise.all([
          import("three"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/utils/SkeletonUtils.js"),
          import("three/examples/jsm/environments/RoomEnvironment.js"),
          import("three/examples/jsm/geometries/RoundedBoxGeometry.js"),
        ]);
      return {
        THREE,
        GLTFLoader: loaderModule.GLTFLoader,
        cloneModel: skeletonModule.clone,
        RoomEnvironment: environmentModule.RoomEnvironment,
        RoundedBoxGeometry: roundedBoxModule.RoundedBoxGeometry,
      };
    },
    ({ THREE, GLTFLoader, cloneModel, RoomEnvironment, RoundedBoxGeometry }) => [
      THREE.Scene,
      GLTFLoader,
      cloneModel,
      RoomEnvironment,
      RoundedBoxGeometry,
    ],
  );
}
