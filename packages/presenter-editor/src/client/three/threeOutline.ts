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

/** Rows that were opened or closed, by the list's key and then the row's */
const openRows = new Map<string, boolean>();

/** Which row was current in each list, to show it again only when that changes */
const currentRows = new Map<string, string>();

interface Row {
  /** What the row is, to remember whether it's open, which is the same each time it's listed */
  readonly key: string;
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
  const rows = scene.meshes.flatMap((mesh, index): Row[] => [
    {
      key: `${index}`,
      label: getName(editor, mesh),
      kind: getKind(mesh),
      depth: 0,
      status: "used",
      isCurrent: mesh === current,
      title: "Click to select it",
      onClick: () => selection.select(mesh, [...parents, scene]),
    },
    ...(isThreeModel(mesh) ? mesh.nodes : []).map((node, nodeIndex): Row => ({
      key: `${index}/${nodeIndex}`,
      label: getTargetLabel(editor, node),
      kind: "Part",
      depth: 1,
      status: "used",
      isCurrent: node === current,
      title: "Click to select it",
      onClick: () => selection.select(node, [...parents, scene, mesh]),
    })),
  ]);
  const listKey = `scene:${getName(editor, scene)}`;
  return rows.length === 0 ? [] : [createList(editor, "In this scene", listKey, rows, false)];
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
    key: `${kind}:${getTargetLabel(editor, target)}`,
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
  const partRows = (parts ?? []).map((part, index): Row => {
    const { isBone, isMesh, name, node, path } = part;
    const location = path.filter((each) => each !== "").join(" › ");
    return {
      // Parts can have the same path, so which one it is in the file tells them apart
      key: `part:${path.join("/")}#${index}`,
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
    key: "model",
    label: getName(editor, model),
    kind: "Model",
    depth: 0,
    status: "used",
    isCurrent: model === current,
    title: "Click to select the whole model",
    onClick: () => selection.select(model, [...parents]),
  };
  const rows = [modelRow, ...partRows, ...otherNodes, ...materialRows];
  return [createList(editor, "Parts", `model:${model.src}`, rows, true)];
}

/** A row in the list, with the rows under it, which it shows or hides. */
interface TreeRow {
  readonly row: Row;
  readonly item: HTMLLIElement;
  readonly button: HTMLButtonElement;
  readonly parent: TreeRow | null;
  readonly children: TreeRow[];
  isOpen: boolean;
}

/**
 * Creates a list that can be made taller or shorter, which scrolls to what's selected. Rows with
 * others under them can be opened and closed, by clicking them or with the arrow keys, and only the
 * top of the list shows at first, along with whatever's selected.
 */
function createList(
  editor: Editor,
  heading: string,
  listKey: string,
  rows: readonly Row[],
  areRootsOpen: boolean,
): HTMLElement {
  const tree = getTree(rows);
  const current = tree.find(({ row }) => row.isCurrent);
  // What's selected is shown when it's chosen, but its parents can be closed again after that
  const isNewCurrent = current !== undefined && currentRows.get(listKey) !== current.row.key;
  if (current !== undefined) {
    currentRows.set(listKey, current.row.key);
  }
  for (const each of tree) {
    // A row opens by itself at first if it's at the top, or the only part in a row that does, like
    // a group that a model's file puts everything in
    const isOpenByDefault =
      each.parent === null
        ? areRootsOpen
        : each.parent.isOpen &&
          each.parent.children.filter(({ row }) => row.kind !== "Material").length === 1;
    each.isOpen = openRows.get(`${listKey}|${each.row.key}`) ?? isOpenByDefault;
  }
  if (isNewCurrent) {
    for (let parent = current.parent; parent !== null; parent = parent.parent) {
      parent.isOpen = true;
      openRows.set(`${listKey}|${parent.row.key}`, true);
    }
  }

  const setOpen = (each: TreeRow, isOpen: boolean) => {
    if (each.children.length > 0) {
      each.isOpen = isOpen;
      openRows.set(`${listKey}|${each.row.key}`, isOpen);
      showRows(tree);
    }
  };
  for (const each of tree) {
    const { button, children, row } = each;
    const toggle = createElement("span", { className: "three-part-toggle" }, [
      children.length > 0 ? "›" : "",
    ]);
    toggle.addEventListener("click", (event) => {
      // Opening or closing a part doesn't select it, or add it to the code
      event.stopPropagation();
      setOpen(each, !each.isOpen);
    });
    button.prepend(toggle);
    button.addEventListener("click", () => {
      setOpen(each, !each.isOpen);
      row.onClick();
    });
    button.addEventListener("keydown", (event) => {
      const target = getKeyTarget(event.key, each, tree, setOpen);
      if (target !== undefined) {
        event.preventDefault();
        // Arrow keys move the selection on the slide, unless they're moving in the list
        event.stopPropagation();
        target?.button.focus();
      }
    });
  }
  showRows(tree);

  const list = createElement(
    "ul",
    { className: "three-outline-list" },
    tree.map(({ item }) => item),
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

/** Puts the rows in a tree, with the rows after a row that are further in being under it. */
function getTree(rows: readonly Row[]): TreeRow[] {
  const tree: TreeRow[] = [];
  const ancestors: TreeRow[] = [];
  for (const row of rows) {
    while (ancestors.length > 0 && ancestors.at(-1)!.row.depth >= row.depth) {
      ancestors.pop();
    }
    const parent = ancestors.at(-1) ?? null;
    const { isCurrent, kind, label, status, title } = row;
    const button = createElement(
      "button",
      {
        className: `three-part ${status}`,
        ariaCurrent: isCurrent ? "true" : null,
        title,
      },
      [createElement("span", {}, [label]), createElement("small", {}, [kind])],
    );
    // Parts without names are left out, so rows are indented by how far in the tree they are
    button.style.setProperty("--depth", String(ancestors.length));
    const each: TreeRow = {
      row,
      item: createElement("li", {}, [button]),
      button,
      parent,
      children: [],
      isOpen: false,
    };
    parent?.children.push(each);
    tree.push(each);
    ancestors.push(each);
  }
  return tree;
}

/** Hides the rows that are under closed ones, and shows which rows are open. */
function showRows(tree: readonly TreeRow[]): void {
  for (const { button, children, isOpen, item, parent } of tree) {
    item.hidden = parent !== null && (parent.item.hidden || !parent.isOpen);
    button.ariaExpanded = children.length > 0 ? String(isOpen) : null;
  }
}

/**
 * Opens or closes a row for an arrow key, and returns the row to move to, which is null if the key
 * did something without moving, or undefined if it doesn't do anything.
 */
function getKeyTarget(
  key: string,
  each: TreeRow,
  tree: readonly TreeRow[],
  setOpen: (each: TreeRow, isOpen: boolean) => void,
): TreeRow | null | undefined {
  const shown = tree.filter(({ item }) => !item.hidden);
  const index = shown.indexOf(each);
  switch (key) {
    case "ArrowDown":
      return shown[index + 1] ?? null;
    case "ArrowUp":
      return shown[index - 1] ?? null;
    case "Home":
      return shown[0];
    case "End":
      return shown.at(-1);
    case "ArrowRight":
      if (each.children.length > 0 && !each.isOpen) {
        setOpen(each, true);
        return null;
      }
      return each.children[0] ?? null;
    case "ArrowLeft":
      if (each.children.length > 0 && each.isOpen) {
        setOpen(each, false);
        return null;
      }
      return each.parent;
    default:
      return undefined;
  }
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
