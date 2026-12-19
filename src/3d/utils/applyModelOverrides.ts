import type * as Three from "three";

import { Color } from "../../types/Color";
import { SlideObject } from "../../types/SlideObject";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { ThreeModel } from "../objects/ThreeModel";
import { ThreeModelMaterial } from "../objects/ThreeModelMaterial";
import { ThreeModelMorph } from "../objects/ThreeModelMorph";
import { ThreeModelNode } from "../objects/ThreeModelNode";
import { ThreeModelTarget } from "../objects/ThreeModelTarget";
import { colorToThreeHex } from "./colorToThreeHex";
import { degreesToRadians } from "./degreesToRadians";
import { getMaterials, isMesh } from "./isMesh";
import {
  collectObjectPaths,
  getPresenterId,
  modelTargetToString,
  objectPathMatches,
} from "./modelPaths";
import { warnOnce } from "./warnOnce";

/**
 * The materials that each mesh in a copy of a model is drawn with when they're changed, one for
 * each of its own. They're kept between frames and copied from its own each time, since a new
 * material would need its shader to be made again.
 */
const changedMaterialsByMesh = new WeakMap<Three.Mesh, (CustomizableMaterial | undefined)[]>();

/** Whether each changed material was see-through when it was last drawn, which its shader uses */
const transparencyByMaterial = new WeakMap<Three.Material, boolean>();

interface MaterialOverrideState {
  readonly opacity: number;
  readonly materialColor: Color | null;
  readonly wireframe: boolean;
}

interface CustomizableMaterial extends Three.Material {
  color?: Three.Color;
  wireframe?: boolean;
}

/** Applies a model's color, opacity, and changes to its materials and nodes to a copy of the model. */
export function applyModelOverrides(
  object: Three.Object3D,
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): void {
  applyModelMaterialOverrides(object, model);
  applyModelMaterialTargetOverrides(object, model, originalModel, getCurrentObject);
  applyModelNodeOverrides(object, model, originalModel, getCurrentObject);
  applyModelMorphs(object, model, originalModel, getCurrentObject);

  // A material's shader depends on whether it's see-through, so it's made again when that changes
  object.traverse((child) => {
    if (!isMesh(child)) {
      return;
    }
    for (const material of getMaterials(child)) {
      const wasTransparent = transparencyByMaterial.get(material);
      if (wasTransparent !== undefined && wasTransparent !== material.transparent) {
        material.needsUpdate = true;
        transparencyByMaterial.set(material, material.transparent);
      }
    }
  });
}

/** Disposes of the changed materials in a copy of a model, once the copy isn't needed. */
export function disposeChangedMaterials(object: Three.Object3D): void {
  object.traverse((child) => {
    if (isMesh(child)) {
      for (const material of changedMaterialsByMesh.get(child) ?? []) {
        material?.dispose();
      }
    }
  });
}

function applyModelMaterialOverrides(object: Three.Object3D, model: ThreeModel): void {
  if (!hasMaterialOverrides(model)) {
    return;
  }

  object.traverse((child) => {
    if (!isMesh(child)) {
      return;
    }
    updateMeshMaterials(child, model, () => true);
  });
}

function applyModelMaterialTargetOverrides(
  object: Three.Object3D,
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): void {
  for (const originalMaterial of originalModel.materials) {
    const material = getCurrentObject(originalMaterial) ?? originalMaterial;
    if (!hasMaterialOverrides(material)) {
      continue;
    }

    let matchCount = 0;
    object.traverse((child) => {
      if (!isMesh(child)) {
        return;
      }

      updateMeshMaterials(child, material, (meshMaterial) => {
        const isMatch = materialMatchesTarget(meshMaterial, material);
        if (isMatch) {
          matchCount++;
        }
        return isMatch;
      });
    });
    warnForTargetMatchCount(model.src, "material", material, matchCount);
  }
}

function applyModelNodeOverrides(
  object: Three.Object3D,
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): void {
  if (originalModel.nodes.length === 0) {
    return;
  }
  const objectPaths = collectObjectPaths(object);
  for (const originalNode of originalModel.nodes) {
    const node = getCurrentObject(originalNode) ?? originalNode;
    const matches = objectPaths.filter((objectPath) => nodeMatchesTarget(objectPath, node));
    warnForTargetMatchCount(model.src, "node", node, matches.length);

    for (const match of matches) {
      applyNodeTransform(match.object, node);
      if (hasMaterialOverrides(node)) {
        applyNodeMaterialOverrides(match.object, node);
      }
    }
  }
}

/** Sets the weights of a model's morph targets, in every mesh that has one with that name. */
function applyModelMorphs(
  object: Three.Object3D,
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): void {
  for (const originalMorph of originalModel.morphs) {
    const morph: ThreeModelMorph = getCurrentObject(originalMorph) ?? originalMorph;
    let matchCount = 0;
    object.traverse((child) => {
      const index = isMesh(child) ? child.morphTargetDictionary?.[morph.name ?? ""] : undefined;
      if (index !== undefined && isMesh(child) && child.morphTargetInfluences !== undefined) {
        child.morphTargetInfluences[index] = morph.weight;
        matchCount++;
      }
    });
    if (matchCount === 0) {
      warnOnce(
        `${model.src}:morph:${morph.name}`,
        `ThreeModel ${model.src} did not find morph target ${JSON.stringify(morph.name)}.`,
      );
    }
  }
}

function applyNodeTransform(object: Three.Object3D, node: ThreeModelNode): void {
  object.position.set(
    object.position.x + node.x,
    object.position.y + node.y,
    object.position.z + node.z,
  );
  object.rotation.set(
    object.rotation.x + degreesToRadians(node.rotationX),
    object.rotation.y + degreesToRadians(node.rotationY),
    object.rotation.z + degreesToRadians(node.rotationZ),
  );
  object.scale.set(
    object.scale.x * node.scale * node.scaleX,
    object.scale.y * node.scale * node.scaleY,
    object.scale.z * node.scale * node.scaleZ,
  );
}

function applyNodeMaterialOverrides(object: Three.Object3D, node: ThreeModelNode): void {
  object.traverse((child) => {
    if (isMesh(child)) {
      updateMeshMaterials(child, node, () => true);
    }
  });
}

/** Finds the parts of a copy of a model that a node changes. */
export function findNodeObjects(root: Three.Object3D, node: ThreeModelNode): Three.Object3D[] {
  return collectObjectPaths(root)
    .filter((objectPath) => nodeMatchesTarget(objectPath, node))
    .map(({ object }) => object);
}

function nodeMatchesTarget(
  objectPath: { readonly object: Three.Object3D; readonly path: readonly string[] },
  target: ThreeModelNode,
): boolean {
  if (target.path !== null) {
    return objectPathMatches(objectPath.path, target.path);
  }
  if (target.presenterId !== null) {
    return getPresenterId(objectPath.object) === target.presenterId;
  }
  if (target.name !== null) {
    return objectPath.object.name === target.name;
  }
  return false;
}

function materialMatchesTarget(material: Three.Material, target: ThreeModelMaterial): boolean {
  if (target.presenterId !== null) {
    return getPresenterId(material) === target.presenterId;
  }
  if (target.name !== null) {
    return material.name === target.name;
  }
  return false;
}

function warnForTargetMatchCount(
  src: string,
  targetType: "material" | "node",
  target: ThreeModelTarget | Omit<ThreeModelTarget, "path">,
  matchCount: number,
): void {
  if (matchCount === 1 || (targetType === "material" && matchCount > 1)) {
    return;
  }

  const targetDescription = modelTargetToString(target);
  warnOnce(
    `${src}:${targetType}:${targetDescription}:${matchCount}`,
    matchCount === 0
      ? `ThreeModel ${src} did not find ${targetType} target ${targetDescription}.`
      : `ThreeModel ${src} found ${matchCount} ${targetType} targets for ${targetDescription}. Use a path or presenterId to make the target unique.`,
  );
}

function updateMeshMaterials(
  mesh: Three.Mesh,
  state: MaterialOverrideState,
  predicate: (material: Three.Material) => boolean,
): void {
  const materials = getMaterials(mesh);
  let didUpdate = false;
  const updatedMaterials = materials.map((material, index) => {
    if (!predicate(material)) {
      return material;
    }
    didUpdate = true;
    const updatedMaterial = getChangedMaterial(mesh, index, material);
    applyMaterialOverride(updatedMaterial, state);
    return updatedMaterial;
  });

  if (didUpdate) {
    mesh.material = Array.isArray(mesh.material) ? updatedMaterials : updatedMaterials[0]!;
  }
}

/**
 * Returns the material that a mesh is drawn with when one of its materials is changed, which is
 * the material itself if it has already been changed in this frame.
 */
function getChangedMaterial(
  mesh: Three.Mesh,
  index: number,
  material: Three.Material,
): CustomizableMaterial {
  let changedMaterials = changedMaterialsByMesh.get(mesh);
  if (changedMaterials === undefined) {
    changedMaterials = [];
    changedMaterialsByMesh.set(mesh, changedMaterials);
  }
  const changedMaterial = changedMaterials[index];
  if (changedMaterial === material) {
    return changedMaterial;
  }
  if (changedMaterial === undefined) {
    const newMaterial = material.clone() as CustomizableMaterial;
    changedMaterials[index] = newMaterial;
    transparencyByMaterial.set(newMaterial, newMaterial.transparent);
    return newMaterial;
  }
  return changedMaterial.copy(material);
}

function applyMaterialOverride(material: CustomizableMaterial, state: MaterialOverrideState): void {
  if (state.materialColor !== null && material.color !== undefined) {
    material.color.setHex(colorToThreeHex(state.materialColor));
  }

  const targetOpacity =
    material.opacity *
    state.opacity *
    (state.materialColor !== null ? getAlphaForColor(state.materialColor) : 1);
  if (targetOpacity !== material.opacity) {
    material.opacity = targetOpacity;
    material.transparent = true;
  }

  if (state.wireframe) {
    material.wireframe = true;
  }
}

function hasMaterialOverrides(state: MaterialOverrideState): boolean {
  return state.materialColor !== null || state.opacity !== 1 || state.wireframe;
}
