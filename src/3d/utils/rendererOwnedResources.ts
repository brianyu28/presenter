import type * as Three from "three";

/**
 * Marks something that belongs to a single frame, so that it's disposed after the next frame.
 */
export function markRendererOwnedResource(resource: { userData: Record<string, unknown> }): void {
  resource.userData.presenterRendererOwned = true;
}

export function isRendererOwnedResource(resource: { userData?: Record<string, unknown> }): boolean {
  return resource.userData?.presenterRendererOwned === true;
}

export function disposeRendererOwnedResources(object: Three.Object3D): void {
  object.traverse((child) => {
    if (!isMesh(child)) {
      return;
    }

    // Skeletons are never shared between clones of a model
    if (isSkinnedMesh(child)) {
      child.skeleton.dispose();
    }

    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (isRendererOwnedResource(material)) {
        material.dispose();
      }
    }
  });
}

export function isMesh(object: Three.Object3D): object is Three.Mesh {
  return "isMesh" in object && object.isMesh === true;
}

function isSkinnedMesh(object: Three.Object3D): object is Three.SkinnedMesh {
  return "isSkinnedMesh" in object && object.isSkinnedMesh === true;
}
