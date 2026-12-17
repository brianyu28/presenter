import type { SlideObject } from "presenter";

import { api } from "../api";
import type { Point } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { getObjectAtPath, getPathToObject } from "../session/objects";
import { findPickedPart, getModelParts, ModelPart } from "./modelParts";
import {
  getSceneFrame,
  getThreeApi,
  isThreeModel,
  isThreeScene,
  ThreeModelObject,
  ThreeScenePick,
  ThreeSceneObject,
} from "./threeApi";

/** Returns what's at a point on the canvas in a scene, or null if nothing is there. */
export function pickInScene(
  editor: Editor,
  scene: ThreeSceneObject,
  canvasPoint: Point,
): ThreeScenePick | null {
  const three = getThreeApi(editor);
  const frame = getSceneFrame(editor, scene);
  if (three === null || frame === null) {
    return null;
  }
  const { x, y } = frame.fromCanvas(canvasPoint);
  return three.pickThreeScene(scene, x, y);
}

/**
 * Returns what's at a point among the objects in a 3D scene or model, which aren't drawn on their
 * own, so can't be found like other objects. Returns undefined if the parent isn't one of those.
 */
export function pickThreeChild(
  editor: Editor,
  ancestors: readonly SlideObject[],
  canvasPoint: Point,
): SlideObject | null | undefined {
  const parent = ancestors.at(-1);
  if (isThreeScene(parent)) {
    return pickInScene(editor, parent, canvasPoint)?.mesh ?? null;
  }
  const scene = ancestors.at(-2);
  if (isThreeModel(parent) && isThreeScene(scene)) {
    const picked = pickInScene(editor, scene, canvasPoint);
    const parts = picked?.mesh === parent ? getModelParts(editor, parent) : null;
    if (picked == null || parts === null) {
      return null;
    }
    // The innermost part that can be changed, like the bone that moves a rigged model's arm
    for (let length = picked.path.length; length > 0; length--) {
      const node = findPickedPart(parts, picked.path.slice(0, length))?.node;
      if (node !== undefined) {
        return node;
      }
    }
    return null;
  }
  return undefined;
}

/**
 * Selects what's at a point in a 3D scene: a mesh in the scene, or a part of the selected model.
 * Parts that can't be changed yet are added to the model's nodes, so that they can. Returns false
 * if the selection isn't in a scene, so that something else can handle the double-click.
 */
export function selectThreePart(editor: Editor, canvasPoint: Point): boolean {
  const { selection } = editor;
  const main = selection.main;
  if (main === null) {
    return false;
  }
  const { object, parents } = main;
  if (isThreeScene(object)) {
    const mesh = pickInScene(editor, object, canvasPoint)?.mesh;
    if (mesh !== undefined) {
      selection.select(mesh, [...parents, object]);
    }
    return true;
  }
  const model = isThreeModel(object) ? object : parents.at(-1);
  const modelParents = model === object ? parents : parents.slice(0, -1);
  const scene = modelParents.at(-1);
  if (!isThreeModel(model) || !isThreeScene(scene)) {
    return isThreeScene(scene) || isThreeScene(parents.at(-1));
  }

  // In a model, the part is the innermost one with a name, like a bone in a rigged model
  const picked = pickInScene(editor, scene, canvasPoint);
  const parts = picked?.mesh === model ? getModelParts(editor, model) : null;
  const part = picked != null && parts !== null ? findPickedPart(parts, picked.path) : undefined;
  if (part === undefined) {
    return true;
  }
  if (part.node !== undefined) {
    selection.select(part.node, [...modelParents, model]);
  } else {
    void addModelNode(editor, model, part, modelParents);
  }
  return true;
}

/**
 * Adds a part of a model to the ones that can be changed, and selects it, once nothing else is
 * changing the code. This is queued, so an action that's already running mustn't wait for it.
 */
export function addModelNode(
  editor: Editor,
  model: ThreeModelObject,
  part: ModelPart,
  parents: readonly SlideObject[],
): Promise<void> {
  const { edits, messages, position, slide } = editor;
  const modelPath = slide && getPathToObject(slide, position.slideIndex, [...parents, model]);
  if (modelPath === null) {
    return Promise.resolve();
  }
  return edits.run(async () => {
    // The presentation could have reloaded since, with a new copy of the model
    const presentation = editor.session?.presentation;
    const current = presentation && getObjectAtPath(presentation, modelPath);
    if (!isThreeModel(current) || current.src !== model.src) {
      return;
    }
    const location = editor.source.getLocation(current);
    if (location === undefined || location.callee !== "ThreeModel") {
      messages.showNote("This model's parts can only be added in its code.");
      return;
    }
    // A model's parts come before its materials among the objects in it
    const childIndex = current.nodes.length;
    const count = current.nodes.length + 1;
    await edits.send(
      () =>
        api.addModelNode({
          site: location.id,
          name: part.name,
          ...(part.uniquePath === null ? {} : { path: part.uniquePath }),
        }),
      {
        isCorrect: (session) => {
          const added = getObjectAtPath(session.presentation, modelPath);
          return isThreeModel(added) && added.nodes.length === count;
        },
        selection: [{ ...modelPath, childIndices: [...modelPath.childIndices, childIndex] }],
      },
    );
  });
}
