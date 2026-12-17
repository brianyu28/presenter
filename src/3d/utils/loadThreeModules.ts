import { ThreeModules } from "../types/ThreeModules";

export async function loadThreeModules(): Promise<ThreeModules> {
  try {
    const [THREE, loaderModule, skeletonModule, environmentModule] = await Promise.all([
      import("three"),
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/utils/SkeletonUtils.js"),
      import("three/examples/jsm/environments/RoomEnvironment.js"),
    ]);
    return {
      THREE,
      GLTFLoader: loaderModule.GLTFLoader,
      cloneModel: skeletonModule.clone,
      RoomEnvironment: environmentModule.RoomEnvironment,
    };
  } catch (error) {
    throw new Error(
      'Presenter 3D rendering requires the "three" package. Install it with: npm install three',
      { cause: error },
    );
  }
}
