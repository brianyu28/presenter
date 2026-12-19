import type * as Three from "three";

import { SlideObject } from "../../types/SlideObject";
import { setParentChangeHandler } from "../../utils/animate/parentChanges";
import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeModel } from "../objects/ThreeModel";
import { ThreeModelNode } from "../objects/ThreeModelNode";
import { ThreeObjectType } from "../objects/ThreeObjectType";
import { getThreeModules } from "../renderers/renderedScenes";
import { ThreeModules } from "../types/ThreeModules";
import { findNodeObjects } from "./applyModelOverrides";
import { degreesToRadians } from "./degreesToRadians";
import { ModelCopy, updateModelCopy } from "./modelCopies";
import { getNodeModel } from "./modelNodes";

/*
 * A mesh's position, rotation and scale are measured from its parent, when it has one. When an
 * animation gives it a new parent, it's moved into the new parent's space first, as everything is
 * at that moment, so that it stays where it is. The animation then moves it from there.
 */

type GetObject = <T extends SlideObject>(object: T) => T | undefined;

/** What a mesh can be in: another mesh, or a node in a model. */
export type ThreeParent = ThreeMesh | ThreeModelNode;

/** The meshes whose `parent` can change. */
const MESH_TYPES = [
  ThreeObjectType.BOX,
  ThreeObjectType.MODEL,
  ThreeObjectType.PRESENTER_GROUP,
  ThreeObjectType.SPHERE,
];

/** Copies of models that are posed to find where their nodes are, one for each model file. */
const posedCopyBySrc = new Map<string, ModelCopy | null>();

export function installParentSpace(): void {
  for (const objectType of MESH_TYPES) {
    setParentChangeHandler(objectType, (object, parent, getObject) =>
      moveToParent(object as ThreeMesh, parent as ThreeParent | null, getObject),
    );
  }
}

/**
 * Returns the position, rotation and scale that put a mesh where it is now, measured from a new
 * parent instead, or null if three isn't loaded.
 */
function moveToParent(
  mesh: ThreeMesh,
  parent: ThreeParent | null,
  getObject: GetObject,
): Partial<ThreeMesh> | null {
  const modules = getThreeModules();
  if (modules === null) {
    return null;
  }
  const { THREE } = modules;

  // Its own scale is left out and kept, so that a mesh that's shrunk to nothing can be moved too
  const unscaled = getLocalMatrix(THREE, { ...mesh, scale: 1, scaleX: 1, scaleY: 1, scaleZ: 1 });
  const world =
    mesh.parent === null
      ? unscaled
      : getWorldMatrix(modules, mesh.parent, getObject, new Set()).multiply(unscaled);
  const parentWorld =
    parent === null ? new THREE.Matrix4() : getWorldMatrix(modules, parent, getObject, new Set());
  if (Math.abs(parentWorld.determinant()) < 1e-12) {
    // A parent that's shrunk to nothing has no space to measure from
    return { parent };
  }

  const local = parentWorld.invert().multiply(world);
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  local.decompose(position, quaternion, scale);
  const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
  return {
    parent,
    x: position.x,
    y: position.y,
    z: position.z,
    ...closestRotation(
      [euler.x, euler.y, euler.z].map(radiansToDegrees) as [number, number, number],
      mesh,
    ),
    // Scaled parents scale what's in them, so a mesh in a bigger parent is made smaller to match.
    // A mirrored parent's flip shows up as a negative x scale, which isn't a change in size.
    scale: (mesh.scale * (Math.abs(scale.x) + scale.y + scale.z)) / 3,
  };
}

/** Returns where a mesh or node is in its scene, with everything that it's in. */
function getWorldMatrix(
  modules: ThreeModules,
  object: ThreeParent,
  getObject: GetObject,
  visited: Set<ThreeParent>,
): Three.Matrix4 {
  const { THREE } = modules;
  if (visited.has(object)) {
    // A mesh that's in itself, through its parents, can't be anywhere
    return new THREE.Matrix4();
  }
  visited.add(object);

  if (object.objectType === ThreeObjectType.MODEL_NODE) {
    const node = object as ThreeModelNode;
    const model = getNodeModel(node);
    if (model === null || getObject(model) === undefined) {
      return new THREE.Matrix4();
    }
    return getWorldMatrix(modules, model, getObject, visited).multiply(
      getNodeMatrix(modules, model, node, getObject),
    );
  }

  const mesh = getObject(object as ThreeMesh) ?? (object as ThreeMesh);
  const local = getLocalMatrix(THREE, mesh);
  return mesh.parent === null
    ? local
    : getWorldMatrix(modules, mesh.parent, getObject, visited).multiply(local);
}

/** Returns a mesh's own position, rotation and scale, as three applies them. */
export function getLocalMatrix(THREE: typeof Three, mesh: ThreeMesh): Three.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(mesh.x, mesh.y, mesh.z),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        degreesToRadians(mesh.rotationX),
        degreesToRadians(mesh.rotationY),
        degreesToRadians(mesh.rotationZ),
      ),
    ),
    new THREE.Vector3(mesh.scale * mesh.scaleX, mesh.scale * mesh.scaleY, mesh.scale * mesh.scaleZ),
  );
}

/**
 * Returns where a node is in its model, as the model is posed, by posing a copy of it. Returns no
 * change if the model hasn't loaded, or doesn't have the node.
 */
function getNodeMatrix(
  { THREE, cloneModel }: ThreeModules,
  originalModel: ThreeModel,
  originalNode: ThreeModelNode,
  getObject: GetObject,
): Three.Matrix4 {
  const model = getObject(originalModel) ?? originalModel;
  const copy = updateModelCopy(
    THREE,
    cloneModel,
    posedCopyBySrc.get(model.src) ?? null,
    model,
    originalModel,
    getObject,
  );
  posedCopyBySrc.set(model.src, copy);
  const node = getObject(originalNode) ?? originalNode;
  const target = copy === null ? undefined : findNodeObjects(copy.root, node)[0];
  if (copy === null || target === undefined) {
    return new THREE.Matrix4();
  }
  copy.root.updateMatrixWorld(true);
  return copy.root.matrixWorld.clone().invert().multiply(target.matrixWorld);
}

/**
 * The same rotation can be written as two sets of angles, each plus or minus whole turns. Returns
 * the one closest to the mesh's rotation before, so that animating from it turns the short way.
 */
function closestRotation(
  [x, y, z]: [number, number, number],
  before: ThreeMesh,
): Pick<ThreeMesh, "rotationX" | "rotationY" | "rotationZ"> {
  const ways = [
    [x, y, z],
    [x + 180, 180 - y, z + 180],
  ].map(([wayX, wayY, wayZ]) => ({
    rotationX: nearestTurn(before.rotationX, wayX!),
    rotationY: nearestTurn(before.rotationY, wayY!),
    rotationZ: nearestTurn(before.rotationZ, wayZ!),
  }));
  const distance = (way: (typeof ways)[number]) =>
    Math.abs(way.rotationX - before.rotationX) +
    Math.abs(way.rotationY - before.rotationY) +
    Math.abs(way.rotationZ - before.rotationZ);
  return distance(ways[0]!) <= distance(ways[1]!) ? ways[0]! : ways[1]!;
}

/** The angle equal to `target`, plus or minus whole turns, that's closest to `from`. */
function nearestTurn(from: number, target: number): number {
  return target + 360 * Math.round((from - target) / 360);
}

function radiansToDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}
