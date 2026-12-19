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

/** The parts of each model, since they're needed each time the pointer moves over it */
const partsByModel = new WeakMap<
  ThreeModelObject,
  { src: string; nodes: readonly ThreeModelTarget[]; nodeCount: number; parts: ModelPart[] }
>();

/** Returns the named parts in a model's file, or null if the model hasn't loaded. */
export function getModelParts(editor: Editor, model: ThreeModelObject): ModelPart[] | null {
  const cached = partsByModel.get(model);
  if (
    cached !== undefined &&
    cached.src === model.src &&
    cached.nodes === model.nodes &&
    cached.nodeCount === model.nodes.length
  ) {
    return cached.parts;
  }
  const inspection = getThreeApi(editor)?.inspectModel(model.src);
  if (inspection == null) {
    return null;
  }
  const parts = inspection.nodes.filter(({ name }) => name !== "");
  const nameCounts = new Map<string, number>();
  for (const { name } of parts) {
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const modelParts = parts.map((part) => ({
    ...part,
    node: model.nodes.find((node) => isNodeFor(node, part)),
    uniquePath: nameCounts.get(part.name) === 1 ? null : getUniquePath(part, parts),
  }));
  partsByModel.set(model, {
    src: model.src,
    nodes: model.nodes,
    nodeCount: model.nodes.length,
    parts: modelParts,
  });
  return modelParts;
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

/** Returns the shortest end of a part's path that's only its own, given that its name isn't. */
function getUniquePath(part: InspectedPart, parts: readonly InspectedPart[]): string | null {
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
