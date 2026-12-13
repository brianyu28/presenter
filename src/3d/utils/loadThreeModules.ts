import { ThreeModules } from "../types/ThreeModules";

export async function loadThreeModules(): Promise<ThreeModules> {
  try {
    const [THREE, loaderModule, skeletonModule] = await Promise.all([
      import("three"),
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/utils/SkeletonUtils.js"),
    ]);
    return {
      THREE,
      GLTFLoader: loaderModule.GLTFLoader,
      cloneModel: skeletonModule.clone,
    };
  } catch (error) {
    throw new Error(
      'Presenter 3D rendering requires the "three" package. Install it with: npm install three',
      { cause: error },
    );
  }
}
