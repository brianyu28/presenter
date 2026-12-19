import type * as Three from "three";

import { SlideObject } from "../../types/SlideObject";
import { ThreeModel } from "../objects/ThreeModel";
import { ThreeModules } from "../types/ThreeModules";
import { applyModelOverrides, disposeChangedMaterials } from "./applyModelOverrides";
import { isMesh } from "./isMesh";
import { getLoadedModelAnimations, getLoadedModelScene } from "./modelCache";
import { warnOnce } from "./warnOnce";

/** A copy of a model that's kept between frames, and how to put it back as it was loaded. */
export interface ModelCopy {
  /** The loaded model that it's a copy of */
  readonly source: Three.Object3D;
  readonly root: Three.Object3D;
  readonly transforms: readonly {
    readonly object: Three.Object3D;
    readonly position: Three.Vector3;
    readonly quaternion: Three.Quaternion;
    readonly scale: Three.Vector3;
  }[];
  /** Each mesh's morph target weights as loaded, for the meshes that have any */
  readonly morphs: readonly { readonly mesh: Three.Mesh; readonly weights: readonly number[] }[];
  readonly materials: readonly {
    readonly mesh: Three.Mesh;
    readonly material: Three.Material | Three.Material[];
  }[];
  mixer: Three.AnimationMixer | null;
  action: Three.AnimationAction | null;
}

/**
 * Returns a copy of a model that's posed and changed to match how it is now, which is `copy` if it's
 * still a copy of the right model, or null if the model isn't loaded.
 */
export function updateModelCopy(
  THREE: typeof Three,
  cloneModel: ThreeModules["cloneModel"],
  copy: ModelCopy | null,
  model: ThreeModel,
  originalModel: ThreeModel,
  getCurrentObject: <TObject extends SlideObject>(object: TObject) => TObject | undefined,
): ModelCopy | null {
  const modelScene = model.src === "" ? null : getLoadedModelScene(model.src);
  if (modelScene === null) {
    if (model.src !== "") {
      warnOnce(`model:${model.src}`, `3D model was not preloaded: ${model.src}`);
    }
    return null;
  }

  if (copy?.source !== modelScene) {
    copy = createModelCopy(cloneModel(modelScene), modelScene);
  }
  resetModelCopy(copy);
  // The clip poses the model first, so that changes to its parts add to the pose
  poseModelWithClip(THREE, copy, model);
  applyModelOverrides(copy.root, model, originalModel, getCurrentObject);
  return copy;
}

/** Frees what a copy of a model uses on the GPU, once it isn't needed. */
export function disposeModelCopy(copy: ModelCopy): void {
  resetModelCopy(copy);
  disposeChangedMaterials(copy.root);
  copy.root.traverse((object) => {
    // Unlike materials and shapes, skeletons aren't shared with the loaded model
    if ((object as Three.SkinnedMesh).isSkinnedMesh) {
      (object as Three.SkinnedMesh).skeleton.dispose();
    }
  });
  copy.mixer?.uncacheRoot(copy.root);
}

function createModelCopy(root: Three.Object3D, source: Three.Object3D): ModelCopy {
  const transforms: ModelCopy["transforms"][number][] = [];
  const materials: ModelCopy["materials"][number][] = [];
  const morphs: ModelCopy["morphs"][number][] = [];
  root.traverse((object) => {
    transforms.push({
      object,
      position: object.position.clone(),
      quaternion: object.quaternion.clone(),
      scale: object.scale.clone(),
    });
    // A rigged mesh's bounds are where it was made, not where its bones move it, so it would be
    // skipped as off screen when it isn't
    if ((object as Three.SkinnedMesh).isSkinnedMesh) {
      object.frustumCulled = false;
    }
    if (isMesh(object)) {
      materials.push({ mesh: object, material: object.material });
      if (object.morphTargetInfluences !== undefined) {
        morphs.push({ mesh: object, weights: [...object.morphTargetInfluences] });
      }
    }
  });
  return { source, root, transforms, materials, morphs, mixer: null, action: null };
}

/** Puts a copy of a model back as it was loaded, before it's changed for a frame. */
function resetModelCopy({ materials, morphs, transforms }: ModelCopy): void {
  for (const { object, position, quaternion, scale } of transforms) {
    object.position.copy(position);
    object.quaternion.copy(quaternion);
    object.scale.copy(scale);
  }
  for (const { material, mesh } of materials) {
    mesh.material = material;
  }
  for (const { mesh, weights } of morphs) {
    mesh.morphTargetInfluences?.splice(0, weights.length, ...weights);
  }
}

/** Poses a copy of a model as it is partway through one of its animations. */
function poseModelWithClip(THREE: typeof Three, copy: ModelCopy, model: ThreeModel): void {
  if (model.clip === null) {
    copy.action?.stop();
    copy.action = null;
    return;
  }
  const clips = getLoadedModelAnimations(model.src);
  const clip = clips.find(({ name }) => name === model.clip);
  if (clip === undefined) {
    const names = clips.map(({ name }) => `"${name}"`).join(", ") || "none";
    warnOnce(
      `clip:${model.src}:${model.clip}`,
      `ThreeModel ${model.src} has no clip "${model.clip}". Its clips: ${names}.`,
    );
    return;
  }
  copy.mixer ??= new THREE.AnimationMixer(copy.root);
  if (copy.action?.getClip() !== clip) {
    copy.action?.stop();
    copy.action = copy.mixer.clipAction(clip);
  }
  const { action, mixer } = copy;
  action.setLoop(model.clipLoop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.clampWhenFinished = !model.clipLoop;
  // Starting it again each frame means that it's posed the same way whichever frame came before.
  // Stopping it, rather than only resetting it, also makes the mixer forget the pose it last set,
  // which it otherwise doesn't set again, though the copy was put back as it was loaded.
  action.stop().play();
  // Just before the end, a clip that doesn't loop is still at its last pose, rather than its first
  const time = Math.max(0, model.clipTime / 1000);
  mixer.setTime(model.clipLoop ? time : Math.min(time, Math.max(0, clip.duration - 1e-6)));
}
