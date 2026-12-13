import type * as Three from "three";

import { Color } from "../../types/Color";
import { SlideObject } from "../../types/SlideObject";
import { getAlphaForColor } from "../../utils/color/getAlphaForColor";
import { ThreeModel } from "../objects/ThreeModel";
import { ThreeModelMaterial } from "../objects/ThreeModelMaterial";
import { ThreeModelNode } from "../objects/ThreeModelNode";
import { ThreeModelTarget } from "../objects/ThreeModelTarget";
import { colorToThreeHex } from "./colorToThreeHex";
import { degreesToRadians } from "./degreesToRadians";
import {
  collectObjectPaths,
  getPresenterId,
  modelTargetToString,
  objectPathMatches,
} from "./modelPaths";
import {
  isMesh,
  isRendererOwnedResource,
  markRendererOwnedResource,
} from "./rendererOwnedResources";

const loggedTargetWarningKeys = new Set<string>();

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
  const key = `${src}:${targetType}:${targetDescription}:${matchCount}`;
  if (loggedTargetWarningKeys.has(key)) {
    return;
  }

  loggedTargetWarningKeys.add(key);
  const message =
    matchCount === 0
      ? `ThreeModel ${src} did not find ${targetType} target ${targetDescription}.`
      : `ThreeModel ${src} found ${matchCount} ${targetType} targets for ${targetDescription}. Use a path or presenterId to make the target unique.`;
  console.warn(message);
}

function updateMeshMaterials(
  mesh: Three.Mesh,
  state: MaterialOverrideState,
  predicate: (material: Three.Material) => boolean,
): void {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  let didUpdate = false;
  const updatedMaterials = materials.map((material) => {
    if (!predicate(material)) {
      return material;
    }
    didUpdate = true;
    const updatedMaterial = getWritableMaterial(material);
    applyMaterialOverride(updatedMaterial, state);
    return updatedMaterial;
  });

  if (!didUpdate) {
    return;
  }

  if (Array.isArray(mesh.material)) {
    mesh.material = updatedMaterials;
  } else {
    const updatedMaterial = updatedMaterials[0];
    if (updatedMaterial !== undefined) {
      mesh.material = updatedMaterial;
    }
  }
}

function getWritableMaterial(material: Three.Material): CustomizableMaterial {
  if (isRendererOwnedResource(material)) {
    return material as CustomizableMaterial;
  }

  const updatedMaterial = material.clone() as CustomizableMaterial;
  markRendererOwnedResource(updatedMaterial);
  return updatedMaterial;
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
