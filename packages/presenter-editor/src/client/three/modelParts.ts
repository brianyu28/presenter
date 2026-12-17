import type { Editor } from "../editor";
import { getThreeApi, InspectedPart, ThreeModelObject, ThreeModelTarget } from "./threeApi";

/** A part of a model's file, like a door or a bone, along with what in the code changes it. */
export interface ModelPart extends InspectedPart {
  /** The first of the model's nodes that changes it, if any do */
  readonly node: ThreeModelTarget | undefined;
  /**
   * The shortest end of its path that no other part's path ends with, to find it by when other
   * parts have the same name, or null if its name is enough
   */
  readonly uniquePath: string | null;
}

/** Returns the named parts in a model's file, or null if the model hasn't loaded. */
export function getModelParts(editor: Editor, model: ThreeModelObject): ModelPart[] | null {
  const inspection = getThreeApi(editor)?.inspectModel(model.src);
  if (inspection == null) {
    return null;
  }
  const parts = inspection.nodes.filter(({ name }) => name !== "");
  return parts.map((part) => ({
    ...part,
    node: model.nodes.find((node) => isNodeFor(node, part)),
    uniquePath: getUniquePath(part, parts),
  }));
}

/** Whether a node changes a part, the way that Presenter.js 3D matches them. */
export function isNodeFor(node: ThreeModelTarget, part: InspectedPart): boolean {
  if (node.path != null) {
    const target =
      typeof node.path === "string"
        ? node.path.split("/").filter((name) => name !== "")
        : node.path;
    return endsWith(part.path, target);
  }
  if (node.presenterId != null) {
    return node.presenterId === part.presenterId;
  }
  return node.name !== null && node.name === part.name;
}

/**
 * Returns the part that a point in a model was picked on, from the names down to it, which leave out
 * the model's root and parts without names.
 */
export function findPickedPart(
  parts: readonly ModelPart[],
  pickedPath: readonly string[],
): ModelPart | undefined {
  return parts
    .filter(({ path }) =>
      endsWith(
        path.filter((name) => name !== ""),
        pickedPath,
      ),
    )
    .sort((first, second) => first.path.length - second.path.length)[0];
}

function getUniquePath(part: InspectedPart, parts: readonly InspectedPart[]): string | null {
  if (parts.filter(({ name }) => name === part.name).length === 1) {
    return null;
  }
  for (let length = 2; length <= part.path.length; length++) {
    const end = part.path.slice(-length);
    // A path can't skip over parts without names
    if (end.includes("")) {
      break;
    }
    if (parts.filter(({ path }) => endsWith(path, end)).length === 1) {
      return end.join("/");
    }
  }
  return null;
}

function endsWith(path: readonly string[], end: readonly string[]): boolean {
  const offset = path.length - end.length;
  return end.length > 0 && offset >= 0 && end.every((name, index) => path[offset + index] === name);
}
