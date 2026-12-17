import type { SlideObject } from "presenter";

import { isVisible } from "../canvas/hitTesting";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { createIcon, IconName } from "../interface/icons";
import { findItem } from "../session/lists";
import {
  areSiblings,
  getChildren,
  getSiblingPath,
  isSamePath,
  ObjectPath,
} from "../session/objects";

const ICONS: Partial<Record<string, IconName>> = {
  Text: "text",
  Rectangle: "rectangle",
  Circle: "circle",
  Line: "line",
  Arrow: "arrow",
  Equation: "equation",
  Image: "image",
};

/** An object in the list, or a group of them. */
interface Layer {
  readonly object: SlideObject;
  readonly path: ObjectPath;
  readonly children: SlideObject[];
  /** What the object is called, with which one of that name it is, to keep track of it as it moves */
  readonly key: string;
}

/**
 * Lists everything on the slide, with what's in front first. Objects can be dragged to put them in
 * front of or behind others that are in the same place in the code, including within a group.
 */
export class LayersList {
  /** The groups that were opened or closed, by what they're called */
  private readonly openGroups = new Map<string, boolean>();
  /** The objects being dragged, starting with the one that the pointer is on */
  private dragged: ObjectPath[] | null = null;
  /** The row that was chosen last without Shift, which Shift-clicking selects from */
  private anchor: ObjectPath | null = null;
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
    const visit = (layer: Layer): SlideObject[] => [
      layer.object,
      ...(this.isOpen(layer) ? this.getChildLayers(layer).flatMap(visit) : []),
    ];
    return this.getLayers(this.editor.slide?.objects ?? [], []).flatMap(visit);
  }

  private getLayers(objects: SlideObject[], parentIndices: number[], parentKey = ""): Layer[] {
    const { position, source } = this.editor;
    const counts = new Map<string, number>();
    return objects.map((object, index) => {
      const label = source.getLabel(object);
      const count = counts.get(label) ?? 0;
      counts.set(label, count + 1);
      return {
        object,
        path: { slideIndex: position.slideIndex, childIndices: [...parentIndices, index] },
        children: getChildren(object),
        key: `${parentKey}/${label}#${count}`,
      };
    });
  }

  private getChildLayers({ children, key, path }: Layer): Layer[] {
    return this.getLayers(children, path.childIndices, key);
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
    const label = source.getLabel(object);
    const name = source.getVariableName(object);
    const isOpen = children.length > 0 && this.isOpen(layer);
    const row = createElement(
      "button",
      {
        className: "layer",
        draggable: this.canMove(path, siblings),
        ariaPressed: String(selection.has(object)),
        onclick: (event) => this.choose(path, event),
        onpointerenter: () => overlay.showHover(object),
        onpointerleave: () => overlay.showHover(null),
      },
      [createIcon(ICONS[object.objectType] ?? "component"), name ?? label],
    );
    if (name !== null) {
      row.title = label;
    }
    row.classList.toggle("invisible", drawing === undefined || !isVisible(drawing));
    this.addDragging(row, path);
    const item = createElement("li", {}, [
      createElement("div", { className: "layer-row" }, [
        children.length > 0 && this.createToggle(layer, isOpen),
        row,
      ]),
      isOpen && this.createList(this.getChildLayers(layer)),
    ]);
    item.style.setProperty("--depth", String(path.childIndices.length - 1));
    return item;
  }

  private createToggle({ key }: Layer, isOpen: boolean): HTMLElement {
    const label = isOpen ? "Hide what’s inside" : "Show what’s inside";
    return createElement(
      "button",
      {
        className: "layer-toggle",
        title: label,
        ariaLabel: label,
        ariaExpanded: String(isOpen),
        onclick: () => {
          this.openGroups.set(this.getOpenKey(key), !isOpen);
          void this.editor.propertiesPanel.update();
        },
      },
      ["›"],
    );
  }

  /** Whether a group shows what's in it, which it does to begin with if that's selected. */
  private isOpen({ key, path }: Layer): boolean {
    const selected = this.editor.selection.main?.path.childIndices;
    const isAroundSelected = path.childIndices.every((index, depth) => selected?.[depth] === index);
    return this.openGroups.get(this.getOpenKey(key)) ?? isAroundSelected;
  }

  private getOpenKey(key: string): string {
    return `${this.editor.position.slideIndex}${key}`;
  }

  /**
   * Selects an object, like in a list of files: ⌘ adds it or takes it out, and Shift selects
   * everything from the one chosen before.
   */
  private choose(path: ObjectPath, { ctrlKey, metaKey, shiftKey }: MouseEvent): void {
    const { edits, selection } = this.editor;
    // Where a range starts only counts while it's still selected, rather than chosen somewhere else
    const isSelected = (other: ObjectPath) =>
      selection.getAll().some((selected) => isSamePath(selected.path, other));
    const anchor =
      this.anchor !== null && isSelected(this.anchor)
        ? this.anchor
        : (selection.main?.path ?? null);
    if (shiftKey && anchor !== null && areSiblings(anchor, path)) {
      const [start, end] = [getIndex(anchor), getIndex(path)].sort((a, b) => a - b);
      const others = Array.from({ length: end! - start! + 1 }, (_, offset) =>
        getSiblingPath(path, start! + offset),
      ).filter((other) => !isSamePath(other, anchor));
      // The one chosen first stays the main one
      void edits.run(() => selection.selectPaths([anchor, ...others]));
      return;
    }
    this.anchor = path;
    selection.choosePath(path, metaKey || ctrlKey || shiftKey);
  }

  // Dragging

  private addDragging(row: HTMLElement, path: ObjectPath): void {
    row.addEventListener("dragstart", (event) => {
      this.dragged = this.getDragged(path);
      event.dataTransfer?.setData("text/plain", row.textContent ?? "");
      this.editor.overlay.showHover(null);
    });
    row.addEventListener("dragend", () => this.finishDragging());
    row.addEventListener("dragover", (event) => {
      if (this.dragged !== null && this.canDrop(this.dragged, path)) {
        event.preventDefault();
        // What's in front is listed first, so moving forward is moving up
        const isForward = getIndex(path) > getIndex(this.dragged[0]!);
        this.showDropPosition(row, isForward ? "drop-before" : "drop-after");
      }
    });
    row.addEventListener("dragleave", () => this.showDropPosition(null));
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      const { objectEdits } = this.editor;
      if (this.dragged?.length === 1) {
        void objectEdits.moveTo(this.dragged[0]!, getIndex(path));
      } else if (this.dragged !== null) {
        void objectEdits.moveAllTo(this.dragged, path);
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

  private canDrop(dragged: ObjectPath[], to: ObjectPath): boolean {
    return dragged.every((from) => areSiblings(from, to) && !isSamePath(from, to));
  }

  /** Returns what dragging a row moves: everything that's selected, if the row is. */
  private getDragged(path: ObjectPath): ObjectPath[] {
    const selected = this.editor.selection.getAll().map(({ path: other }) => other);
    return selected.some((other) => isSamePath(other, path))
      ? [path, ...selected.filter((other) => !isSamePath(other, path))]
      : [path];
  }
}

function getIndex({ childIndices }: ObjectPath): number {
  return childIndices.at(-1)!;
}
