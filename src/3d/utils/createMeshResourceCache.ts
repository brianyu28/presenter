import { ThreeMesh } from "../objects/ThreeMesh";
import { disposeWhenCollected } from "./disposeWhenCollected";

interface MeshResource<T> {
  dimensions: readonly number[];
  resource: T;
}

/**
 * Returns a function that gets something that's slow to create for a mesh, such as its geometry.
 * It's kept between frames, only created again if the mesh's dimensions change, and disposed once
 * the mesh is garbage collected.
 */
export function createMeshResourceCache<T extends { dispose(): void }>() {
  const resourceByMesh = new WeakMap<ThreeMesh, MeshResource<T>>();

  return (originalMesh: ThreeMesh, dimensions: readonly number[], create: () => T): T => {
    const existing = resourceByMesh.get(originalMesh);
    if (existing === undefined) {
      const entry = { dimensions, resource: create() };
      resourceByMesh.set(originalMesh, entry);
      disposeWhenCollected(originalMesh, { dispose: () => entry.resource.dispose() });
      return entry.resource;
    }
    if (!existing.dimensions.every((value, index) => value === dimensions[index])) {
      existing.resource.dispose();
      existing.resource = create();
      existing.dimensions = dimensions;
    }
    return existing.resource;
  };
}
