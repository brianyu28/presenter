import type { SlideObject } from "presenter";

import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import type { SelectedObject } from "../session/Selection";
import { getModelParts, isNodeFor } from "./modelParts";
import { addModelNode } from "./picking";
import {
  isThreeMesh,
  isThreeModel,
  isThreeScene,
  ThreeModelObject,
  ThreeModelTarget,
  ThreeSceneObject,
} from "./threeApi";

/** The most that the list is at first, in pixels, before it's made taller or shorter */
const DEFAULT_MAX_HEIGHT = 220;

/** How tall the list was made, which stays the same for the next object that's selected */
let chosenHeight: number | null = null;

/** Watches the list that's showing for being made taller or shorter */
let resizeObserver: ResizeObserver | null = null;

interface Row {
  readonly label: string;
  readonly kind: string;
  readonly depth: number;
  /** Whether it's in the code, rather than only in a model's file, or only in the code */
  readonly status: "used" | "unused" | "missing";
  readonly isCurrent: boolean;
  readonly title: string;
  readonly onClick: () => void;
}

/**
 * Lists what's in a 3D scene or model, at the top of the panel, to go straight to any of it: the
 * objects in a scene, or the parts of a model, with whichever is selected among them.
 */
export function createThreeOutline(editor: Editor, selected: SelectedObject): HTMLElement[] {
  const { object, parents } = selected;
  const parent = parents.at(-1);
  if (isThreeScene(object)) {
    return createSceneList(editor, object, parents, object);
  }
  if (isThreeModel(object)) {
    return createPartsList(editor, object, parents, object);
  }
  if (isThreeModel(parent)) {
    return createPartsList(editor, parent, parents.slice(0, -1), object);
  }
  if (isThreeMesh(object) && isThreeScene(parent)) {
    return createSceneList(editor, parent, parents.slice(0, -1), object);
  }
  return [];
}

/** Lists the objects in a scene, along with the parts of its models that the code changes. */
function createSceneList(
  editor: Editor,
  scene: ThreeSceneObject,
  parents: readonly SlideObject[],
  current: SlideObject,
): HTMLElement[] {
  const { selection } = editor;
  const rows = scene.meshes.flatMap((mesh): Row[] => [
    {
      label: getName(editor, mesh),
      kind: getKind(mesh),
      depth: 0,
      status: "used",
      isCurrent: mesh === current,
      title: "Click to select it",
      onClick: () => selection.select(mesh, [...parents, scene]),
    },
    ...(isThreeModel(mesh) ? mesh.nodes : []).map((node): Row => ({
      label: getTargetLabel(editor, node),
      kind: "Part",
      depth: 1,
      status: "used",
      isCurrent: node === current,
      title: "Click to select it",
      onClick: () => selection.select(node, [...parents, scene, mesh]),
    })),
  ]);
  return rows.length === 0 ? [] : [createList("In this scene", rows)];
}

/**
 * Lists the parts of a model, like its doors or the bones in its rig, under the model itself, and
 * then the materials that the code changes. Parts that the code already changes are selected when
 * they're clicked, and other parts are added to the model's nodes first.
 */
function createPartsList(
  editor: Editor,
  model: ThreeModelObject,
  parents: readonly SlideObject[],
  current: SlideObject,
): HTMLElement[] {
  const { selection } = editor;
  const select = (object: SlideObject) => selection.select(object, [...parents, model]);
  const createTargetRow = (target: ThreeModelTarget, kind: string, isFound: boolean): Row => ({
    label: getTargetLabel(editor, target),
    kind,
    depth: 1,
    status: isFound ? "used" : "missing",
    isCurrent: target === current,
    title: isFound
      ? "Click to select it"
      : "Not found in the model's file, so it doesn't change anything. Click to select it.",
    onClick: () => select(target),
  });

  const parts = getModelParts(editor, model);
  const currentNode = model.nodes.find((node) => node === current);
  const minimumDepth = Math.min(...(parts ?? []).map(({ path }) => path.length));
  const partRows = (parts ?? []).map((part): Row => {
    const { isBone, isMesh, name, node, path } = part;
    const location = path.filter((each) => each !== "").join(" › ");
    return {
      label: name,
      kind: isBone ? "Bone" : isMesh ? "Mesh" : "Group",
      depth: path.length - minimumDepth + 1,
      status: node === undefined ? "unused" : "used",
      isCurrent: currentNode !== undefined && isNodeFor(currentNode, part),
      title:
        node === undefined
          ? `${location}\nNot in the code yet. Click to add it, to change or animate it.`
          : `${location}\nIn the code. Click to select it.`,
      onClick: () =>
        node === undefined ? void addModelNode(editor, model, part, parents) : select(node),
    };
  });
  // Before a model has loaded, the parts that the code changes can still be chosen
  const otherNodes = model.nodes
    .filter((node) => parts === null || !parts.some((part) => isNodeFor(node, part)))
    .map((node) => createTargetRow(node, "Part", parts === null));
  const materialRows = model.materials.map((material) =>
    createTargetRow(material, "Material", true),
  );
  const modelRow: Row = {
    label: getName(editor, model),
    kind: "Model",
    depth: 0,
    status: "used",
    isCurrent: model === current,
    title: "Click to select the whole model",
    onClick: () => selection.select(model, [...parents]),
  };
  return [createList("Parts", [modelRow, ...partRows, ...otherNodes, ...materialRows])];
}

/** Creates a list that can be made taller or shorter, which scrolls to what's selected. */
function createList(heading: string, rows: readonly Row[]): HTMLElement {
  const list = createElement(
    "ul",
    { className: "three-outline-list" },
    rows.map(({ depth, isCurrent, kind, label, onClick, status, title }) => {
      const button = createElement(
        "button",
        {
          className: `three-part ${status}`,
          ariaCurrent: isCurrent ? "true" : null,
          title,
          onclick: onClick,
        },
        [createElement("span", {}, [label]), createElement("small", {}, [kind])],
      );
      button.style.setProperty("--depth", String(depth));
      return createElement("li", {}, [button]);
    }),
  );
  if (chosenHeight === null) {
    list.style.maxHeight = `${DEFAULT_MAX_HEIGHT}px`;
  } else {
    list.style.height = `${chosenHeight}px`;
  }
  // Resizing it sets its height, which the next list starts with. The panel is made again for each
  // selection, so only the newest list is watched.
  resizeObserver?.disconnect();
  resizeObserver = new ResizeObserver(() => {
    if (list.isConnected && list.style.height !== "") {
      chosenHeight = list.offsetHeight;
      list.style.maxHeight = "";
    }
  });
  resizeObserver.observe(list);
  requestAnimationFrame(() => {
    const row = list.querySelector<HTMLElement>("[aria-current]")?.parentElement;
    if (
      row != null &&
      (row.offsetTop < list.scrollTop ||
        row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
    ) {
      list.scrollTop = row.offsetTop - list.clientHeight / 3;
    }
  });
  return createElement("section", { className: "group three-outline" }, [
    createElement("h3", {}, [heading]),
    list,
  ]);
}

function getKind({ objectType }: SlideObject): string {
  return objectType === "ThreeModel" ? "Model" : objectType.replace(/^Three/, "");
}

/** Names a model's node or material by what it's found by in the model's file. */
function getTargetLabel(editor: Editor, target: ThreeModelTarget): string {
  const { name, path, presenterId } = target;
  return (
    (typeof path === "string" ? path : path?.join("/")) ??
    name ??
    presenterId ??
    getName(editor, target)
  );
}

/** Names an object by its constant in the code, if it has one, like the list of layers does. */
function getName(editor: Editor, object: SlideObject): string {
  const { source } = editor;
  const src = (object as { src?: unknown }).src;
  return (
    source.getVariableName(object) ??
    // A model without a name of its own is named after its file
    (typeof src === "string" ? (src.split("/").at(-1) ?? src) : source.getLabel(object))
  );
}
