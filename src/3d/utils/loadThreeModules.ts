import { ThreeModules } from "../types/ThreeModules";

const MISSING_THREE_MESSAGE =
  'Presenter 3D rendering requires the "three" package. Install it with: npm install three';

export async function loadThreeModules(): Promise<ThreeModules> {
  let modules: ThreeModules;
  try {
    const [THREE, loaderModule, skeletonModule, environmentModule] = await Promise.all([
      import("three"),
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/utils/SkeletonUtils.js"),
      import("three/examples/jsm/environments/RoomEnvironment.js"),
    ]);
    modules = {
      THREE,
      GLTFLoader: loaderModule.GLTFLoader,
      cloneModel: skeletonModule.clone,
      RoomEnvironment: environmentModule.RoomEnvironment,
    };
  } catch (error) {
    throw new Error(MISSING_THREE_MESSAGE, { cause: error });
  }

  // Production builds by Vite replace a missing package with an empty module rather than failing
  const { THREE, GLTFLoader, cloneModel, RoomEnvironment } = modules;
  if ([THREE.Scene, GLTFLoader, cloneModel, RoomEnvironment].some((value) => value === undefined)) {
    throw new Error(MISSING_THREE_MESSAGE);
  }
  return modules;
}
