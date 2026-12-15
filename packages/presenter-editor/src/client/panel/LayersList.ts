import type { SlideObject } from "presenter";

import { isVisible } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { createIcon, IconName } from "../interface/icons";
import { findItem } from "../session/lists";
import { getChildren, ObjectPath } from "../session/objects";

const ICONS: Partial<Record<string, IconName>> = {
  Text: "text",
  Rectangle: "rectangle",
  Circle: "circle",
  Line: "line",
  Arrow: "arrow",
  Image: "image",
};

/** An object in the list, or a group of them. */
interface Layer {
  readonly object: SlideObject;
  readonly path: ObjectPath;
  readonly children: SlideObject[];
}

/**
 * Lists everything on the slide, with what's in front first. Objects can be dragged to put them in
 * front of or behind others that are in the same place in the code, including within a group.
 */
export class LayersList {
  /** The groups that were opened or closed, by where they are */
  private readonly openGroups = new Map<string, boolean>();
  private dragged: ObjectPath | null = null;
  private dropRow: HTMLElement | null = null;

  constructor(private readonly editor: Editor) {}

  create(): HTMLElement {
    const { slide } = this.editor;
    const objects = slide?.objects ?? [];
    return createElement("section", { className: "group layers" }, [
      createElement("h3", {}, ["Layers"]),
      objects.length === 0
        ? createElement("p", { className: "hint-text" }, ["There’s nothing on this slide yet."])
        : this.createList(this.getLayers(objects, [])),
    ]);
  }

  /** Returns every object that's listed, which need to have their code loaded to be named. */
  getObjects(): SlideObject[] {
    const visit = ({ children, object, path }: Layer): SlideObject[] => [
      object,
      ...(this.isOpen(path) ? this.getLayers(children, path.childIndices).flatMap(visit) : []),
    ];
    return this.getLayers(this.editor.slide?.objects ?? [], []).flatMap(visit);
  }

  private getLayers(objects: SlideObject[], parentIndices: number[]): Layer[] {
    const { slideIndex } = this.editor.position;
    return objects.map((object, index) => ({
      object,
      path: { slideIndex, childIndices: [...parentIndices, index] },
      children: getChildren(object),
    }));
  }

  private createList(layers: Layer[]): HTMLElement {
    const objects = layers.map(({ object }) => object);
    // The frontmost object is drawn last, so list it first
    const rows = layers.toReversed().map((layer) => this.createLayer(layer, objects));
    return createElement("ul", {}, rows);
  }

  private createLayer(layer: Layer, siblings: SlideObject[]): HTMLElement {
    const { children, object, path } = layer;
    const { overlay, selection, session, source } = this.editor;
    const drawing = session?.runtime.drawings.get(object);
    const isOpen = children.length > 0 && this.isOpen(path);
    const row = createElement(
      "button",
      {
        className: "layer",
        draggable: this.canMove(path, siblings),
        ariaPressed: String(selection.has(object)),
        onclick: (event) => selection.choosePath(path, event.shiftKey),
        onpointerenter: () => overlay.showHover(object),
        onpointerleave: () => overlay.showHover(null),
      },
      [createIcon(ICONS[object.objectType] ?? "component"), source.getLabel(object)],
    );
    row.classList.toggle("invisible", drawing === undefined || !isVisible(drawing));
    this.addDragging(row, path);
    const item = createElement("li", {}, [
      createElement("div", { className: "layer-row" }, [
        children.length > 0 && this.createToggle(path, isOpen),
        row,
      ]),
      isOpen && this.createList(this.getLayers(children, path.childIndices)),
    ]);
    item.style.setProperty("--depth", String(path.childIndices.length - 1));
    return item;
  }

  private createToggle(path: ObjectPath, isOpen: boolean): HTMLElement {
    const label = isOpen ? "Hide what’s inside" : "Show what’s inside";
    return createElement(
      "button",
      {
        className: "layer-toggle",
        title: label,
        ariaLabel: label,
        ariaExpanded: String(isOpen),
        onclick: () => {
          this.openGroups.set(getKey(path), !isOpen);
          void this.editor.panel.update();
        },
      },
      ["›"],
    );
  }

  /** Whether a group shows what's in it, which it does to begin with if that's selected. */
  private isOpen(path: ObjectPath): boolean {
    const selected = this.editor.selection.main?.path.childIndices;
    const isAroundSelected = path.childIndices.every((index, depth) => selected?.[depth] === index);
    return this.openGroups.get(getKey(path)) ?? isAroundSelected;
  }

  // Dragging

  private addDragging(row: HTMLElement, path: ObjectPath): void {
    row.addEventListener("dragstart", (event) => {
      this.dragged = path;
      event.dataTransfer?.setData("text/plain", row.textContent ?? "");
      this.editor.overlay.showHover(null);
    });
    row.addEventListener("dragend", () => this.finishDragging());
    row.addEventListener("dragover", (event) => {
      if (this.dragged !== null && this.canDrop(this.dragged, path)) {
        event.preventDefault();
        // What's in front is listed first, so moving forward is moving up
        const isForward = getIndex(path) > getIndex(this.dragged);
        this.showDropPosition(row, isForward ? "drop-before" : "drop-after");
      }
    });
    row.addEventListener("dragleave", () => this.showDropPosition(null));
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      if (this.dragged !== null) {
        void this.editor.objects.moveTo(this.dragged, getIndex(path));
      }
      this.finishDragging();
    });
  }

  private finishDragging(): void {
    this.dragged = null;
    this.showDropPosition(null);
  }

  private showDropPosition(row: HTMLElement | null, className = ""): void {
    this.dropRow?.classList.remove("drop-before", "drop-after");
    this.dropRow = row;
    row?.classList.add(className);
  }

  /** Whether the code for an object also has something else to trade places with. */
  private canMove({ childIndices }: ObjectPath, siblings: SlideObject[]): boolean {
    const { session } = this.editor;
    const found = session && findItem(session.runtime, siblings, childIndices.at(-1)!);
    return found !== null && found.count < siblings.length;
  }

  private canDrop(from: ObjectPath, to: ObjectPath): boolean {
    const getParentKey = ({ childIndices }: ObjectPath) => childIndices.slice(0, -1).join();
    return getParentKey(from) === getParentKey(to) && getIndex(from) !== getIndex(to);
  }
}

function getIndex({ childIndices }: ObjectPath): number {
  return childIndices.at(-1)!;
}

function getKey({ childIndices, slideIndex }: ObjectPath): string {
  return `${slideIndex}:${childIndices.join()}`;
}
