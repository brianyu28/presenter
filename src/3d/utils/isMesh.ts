import type * as Three from "three";

export function isMesh(object: Three.Object3D): object is Three.Mesh {
  return "isMesh" in object && object.isMesh === true;
}

/** Returns a mesh's materials, whether it has one or several. */
export function getMaterials(mesh: Three.Mesh): Three.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}
