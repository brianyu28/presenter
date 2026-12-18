import type { ThreeModel } from "../objects/ThreeModel";
import type { ThreeModelNode } from "../objects/ThreeModelNode";

/** The model that each node was made in, since nodes don't refer to their model. */
const modelByNode = new WeakMap<ThreeModelNode, ThreeModel>();

/** Remembers that a model's nodes are in it, so that a mesh in one of its nodes can find it. */
export function rememberModelNodes(model: ThreeModel): void {
  for (const node of model.nodes) {
    modelByNode.set(node, model);
  }
}

/** Returns the model that a node is in, or null if it isn't in one. */
export function getNodeModel(node: ThreeModelNode): ThreeModel | null {
  return modelByNode.get(node) ?? null;
}
