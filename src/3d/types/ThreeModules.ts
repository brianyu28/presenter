import type * as Three from "three";

export interface GLTFLoaderLike {
  load: (
    url: string,
    onLoad: (gltf: { scene: Three.Object3D; animations?: Three.AnimationClip[] }) => void,
    onProgress?: ((event: ProgressEvent) => void) | undefined,
    onError?: ((error: unknown) => void) | undefined,
  ) => void;
  parse: (
    data: ArrayBuffer,
    path: string,
    onLoad: (gltf: { scene: Three.Object3D }) => void,
    onError?: (error: unknown) => void,
  ) => void;
}

export interface ThreeModules {
  readonly THREE: typeof Three;
  readonly GLTFLoader: new () => GLTFLoaderLike;

  /** Clones a model, including any skeleton that it's rigged with. */
  readonly cloneModel: (model: Three.Object3D) => Three.Object3D;

  /** Creates soft light from all around, like in a photo studio, for environment lighting. */
  readonly RoomEnvironment: new () => Three.Scene & { dispose(): void };

  /** Creates a box with rounded edges and corners. */
  readonly RoundedBoxGeometry: new (
    width: number,
    height: number,
    depth: number,
    segments: number,
    radius: number,
  ) => Three.BufferGeometry;
}
