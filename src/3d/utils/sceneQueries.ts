import type * as Three from "three";

import { ThreeMesh } from "../objects/ThreeMesh";
import { ThreeModelNode } from "../objects/ThreeModelNode";
import { ThreeScene } from "../objects/ThreeScene";
import { getMainView, getThreeModules } from "../renderers/renderedScenes";
import { findNodeObjects } from "./applyModelOverrides";
import { getDrawnObject3D } from "./createObject3D";

/** What's at a point in a scene: the mesh, and for a model, the path to the part that's there. */
export interface ThreeScenePick {
  /** The mesh in the scene's `meshes`, as it was created rather than as it's animated */
  readonly mesh: ThreeMesh;
  /**
   * For a model, the names from the model's root to the part that's at the point, which is a bone
   * for a rigged model. The part that's moved is often one of the parts that it's in.
   */
  readonly path: readonly string[];
  /** The point in the scene, in its own units */
  readonly point: { readonly x: number; readonly y: number; readonly z: number };
}

/** Where a mesh or part of a model is on the screen, in the slide's units from the scene's corner. */
export interface ThreeObjectMeasurement {
  /** A box around it, or around its bones for a bone in a rig */
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  /** The point that it moves and turns around */
  readonly origin: { readonly x: number; readonly y: number };
  /**
   * Where the origin moves on the screen when its `x`, `y`, or `z` increase by one, which can be
   * scaled or turned by what it's in.
   */
  readonly axes: readonly [
    { readonly x: number; readonly y: number },
    { readonly x: number; readonly y: number },
    { readonly x: number; readonly y: number },
  ];
}

let raycaster: Three.Raycaster | null = null;

/**
 * Finds what's at a point in a scene as it was last drawn on its slide, where the point is in the
 * slide's units from the scene's top left corner, or returns null if nothing is there.
 */
export function pickThreeScene(scene: ThreeScene, x: number, y: number): ThreeScenePick | null {
  const view = getMainView(scene);
  const modules = getThreeModules();
  if (view === null || modules === null) {
    return null;
  }
  const { THREE } = modules;
  const { camera, sceneObject, state } = view;
  raycaster ??= new THREE.Raycaster();
  raycaster.setFromCamera(
    new THREE.Vector2((x / sceneObject.width) * 2 - 1, 1 - (y / sceneObject.height) * 2),
    camera,
  );
  state.scene.updateMatrixWorld(true);
  // Rigged meshes are hit where they're posed, rather than where they were when first measured
  state.scene.traverse(updateSkinnedBounds);
  for (const hit of raycaster.intersectObjects(state.scene.children, true)) {
    if (!isVisible(hit.object) || hit.object.userData.isShadowFloor === true) {
      continue;
    }
    let root: Three.Object3D | null = hit.object;
    while (root !== null && !state.meshByObject3D.has(root)) {
      root = root.parent;
    }
    if (root === null) {
      continue;
    }
    const part = findBone(hit) ?? hit.object;
    const path: string[] = [];
    for (let object: Three.Object3D | null = part; object !== null && object !== root;) {
      if (object.name !== "") {
        path.unshift(object.name);
      }
      object = object.parent;
    }
    return {
      mesh: state.meshByObject3D.get(root)!,
      path,
      point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    };
  }
  return null;
}

/**
 * Measures a mesh in a scene, or a node in a model, as the scene was last drawn on its slide.
 * Returns null if it isn't in the scene, like when the model hasn't loaded.
 */
export function measureThreeObject(
  sceneObject: ThreeScene,
  mesh: ThreeMesh,
  node: ThreeModelNode | null = null,
): ThreeObjectMeasurement | null {
  const view = getMainView(sceneObject);
  const modules = getThreeModules();
  const root = getDrawnObject3D(mesh);
  if (view === null || modules === null || root === null || !isInScene(root, view.state.scene)) {
    return null;
  }
  const target = node === null ? root : findNodeObjects(root, node)[0];
  if (target === undefined) {
    return null;
  }
  const { THREE } = modules;
  const { camera } = view;
  const { width, height } = view.sceneObject;
  view.state.scene.updateMatrixWorld(true);
  const project = (point: Three.Vector3) => {
    const projected = point.clone().project(camera);
    return { x: ((projected.x + 1) / 2) * width, y: ((1 - projected.y) / 2) * height };
  };

  // Rigged meshes are measured as they're posed, rather than as they were made
  target.traverse(updateSkinnedBounds);
  const box = new THREE.Box3().setFromObject(target);
  const points: { x: number; y: number }[] = [];
  if (!box.isEmpty()) {
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          points.push(project(new THREE.Vector3(x, y, z)));
        }
      }
    }
  } else {
    // A bone has no shape of its own, so it's measured from where it and the bones in it are
    target.traverse((child) => points.push(project(child.getWorldPosition(new THREE.Vector3()))));
  }
  const origin = project(target.getWorldPosition(new THREE.Vector3()));
  const padding = box.isEmpty() ? Math.min(width, height) * 0.03 : 0;
  const left = Math.min(...points.map(({ x }) => x)) - padding;
  const top = Math.min(...points.map(({ y }) => y)) - padding;
  const right = Math.max(...points.map(({ x }) => x)) + padding;
  const bottom = Math.max(...points.map(({ y }) => y)) + padding;

  // Its position is in what it's in, so the axes are too. Each is measured by moving it a little,
  // since a whole unit can be far in perspective, or even behind the camera, then scaled up to one.
  const parent = target.parent ?? view.state.scene;
  const cameraDistance = camera
    .getWorldPosition(new THREE.Vector3())
    .distanceTo(target.getWorldPosition(new THREE.Vector3()));
  const worldStep = (cameraDistance || 1) * 0.001;
  const getAxis = (axis: Three.Vector3) => {
    // The step is measured in the scene, so it's made smaller in a parent that's scaled up
    const start = parent.localToWorld(target.position.clone());
    const unitEnd = parent.localToWorld(target.position.clone().add(axis));
    const step = worldStep / (start.distanceTo(unitEnd) || 1);
    const moved = project(parent.localToWorld(target.position.clone().addScaledVector(axis, step)));
    return { x: (moved.x - origin.x) / step, y: (moved.y - origin.y) / step };
  };
  return {
    bounds: { x: left, y: top, width: right - left, height: bottom - top },
    origin,
    axes: [
      getAxis(new THREE.Vector3(1, 0, 0)),
      getAxis(new THREE.Vector3(0, 1, 0)),
      getAxis(new THREE.Vector3(0, 0, 1)),
    ],
  };
}

/** Measures a rigged mesh again where its bones have moved it, which three doesn't do itself. */
function updateSkinnedBounds(object: Three.Object3D): void {
  if ((object as Three.SkinnedMesh).isSkinnedMesh) {
    (object as Three.SkinnedMesh).computeBoundingBox();
    (object as Three.SkinnedMesh).computeBoundingSphere();
  }
}

/** Whether an object is in a scene, directly or in another mesh, like a hand that holds it. */
function isInScene(object: Three.Object3D, scene: Three.Scene): boolean {
  for (let current = object.parent; current !== null; current = current.parent) {
    if (current === scene) {
      return true;
    }
  }
  return false;
}

/** Whether an object is drawn, which it isn't if it or anything that it's in is hidden. */
function isVisible(object: Three.Object3D): boolean {
  for (let current: Three.Object3D | null = object; current !== null; current = current.parent) {
    if (!current.visible) {
      return false;
    }
  }
  return true;
}

/** For a rigged mesh, returns the bone that moves the point that's hit the most. */
function findBone(hit: Three.Intersection): Three.Object3D | null {
  const mesh = hit.object as Three.SkinnedMesh;
  const { face } = hit;
  if (mesh.isSkinnedMesh !== true || face == null) {
    return null;
  }
  const indices = mesh.geometry.getAttribute("skinIndex");
  const weights = mesh.geometry.getAttribute("skinWeight");
  if (indices === undefined || weights === undefined) {
    return null;
  }
  const weightByBone = new Map<number, number>();
  for (const vertex of [face.a, face.b, face.c]) {
    for (let item = 0; item < 4; item++) {
      const bone = indices.getComponent(vertex, item);
      const weight = weights.getComponent(vertex, item);
      weightByBone.set(bone, (weightByBone.get(bone) ?? 0) + weight);
    }
  }
  const [bestBone] = [...weightByBone].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
  return mesh.skeleton.bones[bestBone] ?? null;
}
