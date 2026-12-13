import { ThreeMesh } from "../objects/ThreeMesh";

interface MeshResource<T> {
  readonly dimensions: readonly number[];
  readonly resource: T;
}

/**
 * Returns a function that gets something that's slow to create for a mesh, such as its geometry.
 * It's kept between frames, and only created again if the mesh's dimensions change.
 */
export function createMeshResourceCache<T extends { dispose(): void }>() {
  const resourceByMesh = new WeakMap<ThreeMesh, MeshResource<T>>();

  return (originalMesh: ThreeMesh, dimensions: readonly number[], create: () => T): T => {
    const existing = resourceByMesh.get(originalMesh);
    if (existing?.dimensions.every((value, index) => value === dimensions[index])) {
      return existing.resource;
    }

    existing?.resource.dispose();
    const resource = create();
    resourceByMesh.set(originalMesh, { dimensions, resource });
    return resource;
  };
}
