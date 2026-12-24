import { getAnimationParts, type Group, type SlideObject } from "presenter";

import type { Clip, ListItem } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { confirmAction, ConfirmOptions } from "../interface/dialog";
import { findItem, FoundItem } from "../session/lists";
import { getSiblingPath, getSiblingsAtPath, isSamePath, ObjectPath } from "../session/objects";
import type { SelectedObject } from "../session/Selection";
import { NEW_OBJECT_OFFSET, offsetPosition } from "./placement";
import type { PropertyValues } from "./PropertyEdits";

/** Objects that were copied, to paste. */
interface Clipboard {
  readonly clips: Clip[];
  /** What animations had changed about each object, which copies need to look the same */
  readonly values: PropertyValues[];
  /** The slide that they're still on, so that copies there don't go right on top of them */
  readonly slideIndex: number | null;
  pasteCount: number;
}

/** A selected object, and the code that adds it to its slide or group. */
interface EditableObject {
  readonly selected: SelectedObject;
  readonly found: FoundItem;
}

/** Changes which objects there are, and their order. */
export class ObjectEdits {
  private clipboard: Clipboard | null = null;

  constructor(private readonly editor: Editor) {}

  get canPaste(): boolean {
    return this.clipboard !== null;
  }

  /** Removes everything that's selected. */
  remove(): Promise<void> {
    return this.editor.edits.run(() => this.removeSelected());
  }

  /**
   * Makes copies of what's selected, in front of it, and selects them. They have the values that
   * are given for each object, or are next to the originals if there aren't any.
   */
  duplicate(values?: PropertyValues[]): Promise<void> {
    return this.editor.edits.run(async () => {
      const { edits, insertion, propertyEdits, selection, source } = this.editor;
      const objects = this.findSelected("duplicated");
      if (objects === null || !this.checkIsOwnCode(objects, "duplicated")) {
        return;
      }
      const originals = objects.map(({ selected }) => selected.object);
      const copyValues = objects.map(({ selected: { object } }, index): PropertyValues => ({
        // Only one object on a slide can match each one on the next slide
        key: null,
        // Copies aren't animated, so they need to have what animations changed to look the same
        ...source.getAnimatedValues(object),
        ...(values?.[index] ??
          offsetPosition(source.getCurrentState(object), NEW_OBJECT_OFFSET, originals)),
      }));
      await source.loadSources(originals);
      const { path, siblingCount } = objects[0]!.selected;
      const objectCounts = insertion.getObjectCounts();
      const plans = objects.map(({ selected }, index) =>
        propertyEdits.planOwnParts(selected.object, copyValues[index]!),
      );
      const didSucceed = await edits.send(
        () =>
          api.duplicateObjects({
            objects: objects.map(({ found, selected }, index) => ({
              item: found.item,
              changes: plans[index]!.edit?.changes ?? [],
            })),
          }),
        {
          isCorrect: ({ presentation }) =>
            getSiblingsAtPath(presentation, path).length > siblingCount,
          selection: getCopyPaths(objects),
        },
      );
      // Values that don't come from the code that was copied can only change once there's a copy
      if (didSucceed && selection.main !== null) {
        await propertyEdits.amendSelected(copyValues);
      }
      if (didSucceed && !insertion.describeOtherSlides(objectCounts, "Duplicated")) {
        this.describeSharedPosition(plans.flatMap(({ skipped }) => skipped));
      }
    });
  }

  /** Copies the code for what's selected, so that it can be pasted on any slide. */
  copy(isCutting = false): Promise<void> {
    return this.editor.edits.run(async () => {
      const { messages, position, source } = this.editor;
      const objects = this.findSelected("copied");
      if (objects === null || !this.checkIsOwnCode(objects, "copied")) {
        return;
      }
      const clips = await api.copyObjects(objects.map(({ found }) => found.item));
      this.clipboard = {
        clips,
        values: objects.map(({ selected }) => source.getAnimatedValues(selected.object)),
        slideIndex: isCutting ? null : position.slideIndex,
        pasteCount: 0,
      };
      // Pasting in a code editor gives the code
      const code = clips.map(({ text }) => text).join(",\n");
      void navigator.clipboard?.writeText(code).catch(() => {});
      if (isCutting) {
        await this.removeSelected();
      } else {
        const label =
          objects.length > 1
            ? `${objects.length} objects`
            : source.getLabel(objects[0]!.selected.object);
        messages.showNote(
          `Copied ${label}. Paste ${objects.length > 1 ? "them" : "it"} on any slide.`,
        );
      }
    });
  }

  paste(): Promise<void> {
    return this.editor.edits.run(async () => {
      const { clipboard } = this;
      const { insertion, position, propertyEdits, selection } = this.editor;
      if (clipboard === null) {
        return;
      }
      const { clips, slideIndex, values } = clipboard;
      const didSucceed = await insertion.insert(
        (slide) => api.pasteObjects({ slide, clips }),
        clips.length,
      );
      if (!didSucceed) {
        return;
      }
      // Copies on the same slide go next to the originals, rather than on top of them
      const isSameSlide = slideIndex === position.slideIndex;
      if (isSameSlide) {
        clipboard.pasteCount++;
      }
      const offset = NEW_OBJECT_OFFSET * clipboard.pasteCount;
      await propertyEdits.amendSelected(
        selection.getAll().map(({ object }, index) => {
          const animated = values[index] ?? {};
          const state = { ...(object as unknown as Record<string, unknown>), ...animated };
          return {
            ...animated,
            ...(isSameSlide && offsetPosition(state, offset)),
            // An object on the slide could have the same key already, like the original
            ...(this.isKeyUsed(object) && { key: null }),
          };
        }),
      );
    });
  }

  /** Whether another object that isn't in a group on the slide has the same key as an object. */
  private isKeyUsed(object: SlideObject): boolean {
    const { key } = object as { key?: string | null };
    const objects: readonly { key?: string | null }[] = this.editor.slide?.objects ?? [];
    return key != null && objects.some((other) => other !== object && other.key === key);
  }

  /** Puts the selected objects in a group, where the frontmost of them was. */
  group(): Promise<void> {
    return this.editor.edits.run(async () => {
      const { edits, messages, selection } = this.editor;
      if (!selection.hasExtras) {
        messages.showNote("Shift-click to select more objects, then group them.");
        return;
      }
      const objects = this.findSelected("grouped");
      if (objects === null || !this.checkIsOwnCode(objects, "grouped", true)) {
        return;
      }
      const { path, siblingCount } = objects[0]!.selected;
      const groupIndex = Math.max(...objects.map(getIndex)) - (objects.length - 1);
      await edits.send(() => api.groupItems({ items: objects.map(({ found }) => found.item) }), {
        isCorrect: ({ presentation }) =>
          getSiblingsAtPath(presentation, path).length === siblingCount - objects.length + 1,
        selection: [getSiblingPath(path, groupIndex)],
      });
    });
  }

  /** Puts what's in the selected group in its place. */
  /**
   * Ungroups the selected group. Asking first, if that's needed, happens between turns, so that
   * other edits can go on while the question is open.
   */
  async ungroup(): Promise<void> {
    let question: ConfirmOptions | null = null;
    let groupPath: ObjectPath | null = null;
    await this.editor.edits.run(async () => {
      const found = this.findUngroupable();
      if (found !== null) {
        groupPath = found.main.path;
        question = await this.getUngroupQuestion(found.main.object, found.found.item);
      }
    });
    if (groupPath === null || (question !== null && !(await confirmAction(question)))) {
      return;
    }
    await this.editor.edits.run(async () => {
      const found = this.findUngroupable();
      // Anything else that changes in the meantime would need asking about again
      if (found === null || !isSamePath(found.main.path, groupPath)) {
        return;
      }
      const { main } = found;
      const { path, siblingCount } = main;
      const childCount = (main.object as Group).objects.length;
      const index = path.childIndices.at(-1)!;
      await this.editor.edits.send(() => api.ungroupItem(found.found.item), {
        isCorrect: ({ presentation }) =>
          getSiblingsAtPath(presentation, path).length === siblingCount - 1 + childCount,
        selection: Array.from({ length: childCount }, (_, offset) =>
          getSiblingPath(path, index + offset),
        ),
      });
    });
  }

  /** Finds the selected group and its code, or explains why it can't be ungrouped. */
  private findUngroupable(): { main: SelectedObject; found: FoundItem } | null {
    const { messages, selection } = this.editor;
    const { main } = selection;
    if (main?.object.objectType !== "Group") {
      messages.showNote("Select a group to ungroup it.");
      return null;
    }
    const found = selection.findItem(main);
    if (found === null || found.count > 1 || found.listCount > 1) {
      messages.showNote(
        "This group is made by a component, a library, or a loop, so it can’t be ungrouped here.",
      );
      return null;
    }
    return { main, found };
  }

  rename(name: string): Promise<void> {
    return this.editor.edits.run(async () => {
      const { edits, selection } = this.editor;
      const found = selection.main && selection.findItem(selection.main);
      if (found !== null) {
        await edits.send(() => api.renameItem(found.item, name), { isCorrect: () => true });
      }
    });
  }

  /** Moves the selected object in front of or behind the one next to it, or all of them. */
  reorder(direction: 1 | -1, isAll = false): Promise<void> {
    return this.editor.edits.run(async () => {
      const { selection } = this.editor;
      const target = selection.main && this.findReorderTarget(selection.main, direction, isAll);
      if (target !== null) {
        await this.move(selection.main!, target);
      }
    });
  }

  canReorder(direction: 1 | -1): boolean {
    const { main } = this.editor.selection;
    return main !== null && this.findReorderTarget(main, direction, false) !== null;
  }

  /**
   * Moves several objects that are next to each other in the code in front of or behind another
   * one, keeping them in the same order, and selects them.
   */
  moveAllTo(paths: ObjectPath[], targetPath: ObjectPath): Promise<void> {
    return this.editor.edits.run(async () => {
      const { edits, messages, selection, session } = this.editor;
      selection.selectPaths(paths);
      const objects = this.findSelected("moved");
      const { main } = selection;
      if (objects === null || main === null || session === null) {
        return;
      }
      const siblings = selection.getSiblings(main.parents);
      const targetIndex = targetPath.childIndices.at(-1)!;
      const target = findItem(session.runtime, siblings, targetIndex);
      if (
        target === null ||
        objects.some(({ found }) => found.item.list !== target.item.list || found.count > 1)
      ) {
        messages.showNote(
          "These are created separately in the code, so their order can’t be changed here.",
        );
        return;
      }
      const indices = objects.map(({ found }) => found.item.index);
      if (indices.includes(target.item.index)) {
        return;
      }
      // They go past the target, which is where the first one is dragged to
      const isForward = targetIndex > paths[0]!.childIndices.at(-1)!;
      const before = indices.filter((index) => index < target.item.index).length;
      const position = target.item.index - before + (isForward ? 1 : 0);
      // Where they end up is only known when each one in the list is one object
      const offset = target.startIndex - target.item.index;
      const isOneEach = objects.every(
        ({ found }) => found.startIndex - found.item.index === offset,
      );
      const { path, siblingCount } = main;
      await edits.send(
        () =>
          api.moveItems(
            objects.map(({ found }) => found.item),
            position,
          ),
        {
          isCorrect: ({ presentation }) =>
            getSiblingsAtPath(presentation, path).length === siblingCount,
          selection: isOneEach
            ? indices.map((_, order) => getSiblingPath(path, offset + position + order))
            : [],
        },
      );
    });
  }

  /** Moves an object to where another one next to it is, counting from the back. */
  moveTo(path: ObjectPath, targetIndex: number): Promise<void> {
    return this.editor.edits.run(async () => {
      const { messages, selection, session } = this.editor;
      selection.selectPaths([path]);
      const { main } = selection;
      if (main === null || session === null) {
        return;
      }
      const found = selection.findItem(main);
      const siblings = selection.getSiblings(main.parents);
      const target = findItem(session.runtime, siblings, targetIndex);
      if (found === null || found.item.list !== target?.item.list) {
        messages.showNote(
          "These are created separately in the code, so their order can’t be changed here.",
        );
      } else {
        await this.move(main, target);
      }
    });
  }

  /** Says if a copy couldn't go where it was meant to, because of code it shares with the original. */
  private describeSharedPosition(skipped: string[]): void {
    const keys = [...new Set(skipped)].filter((key) =>
      ["x", "y", "startX", "startY"].includes(key),
    );
    if (keys.length > 0) {
      this.editor.messages.showNote(
        `The copy has the same ${formatList(keys.map((key) => key.replace(/^start/, "").toLowerCase()))} as the original, since that comes from code they share.`,
      );
    }
  }

  // Parts of the actions above, for when it's already their turn

  /** Removes what's selected, for an action that's already running. */
  async removeSelected(): Promise<void> {
    const { edits, messages } = this.editor;
    const objects = this.findSelected("removed");
    if (objects === null) {
      return;
    }
    const { path, siblingCount } = objects[0]!.selected;
    const founds = getUniqueItems(objects);
    const removedCount = founds.reduce((sum, { count }) => sum + count, 0);
    const copyCount = founds.reduce((sum, { count, listCount }) => sum + count * listCount, 0);
    const didSucceed = await edits.send(() => api.removeItems(founds.map(({ item }) => item)), {
      isCorrect: ({ presentation }) => {
        // Code in a loop can create some of the objects around it too
        const count = siblingCount - getSiblingsAtPath(presentation, path).length;
        return count >= removedCount && count <= copyCount;
      },
      selection: [],
    });
    if (didSucceed && copyCount > objects.length) {
      messages.showNote(`Removed ${copyCount} objects that the same code creates.`);
    }
  }

  /** Returns what to ask before ungrouping, if it would lose something that the group does. */
  private async getUngroupQuestion(
    group: SlideObject,
    item: ListItem,
  ): Promise<ConfirmOptions | null> {
    const animationCount = getAnimationParts(this.editor.slide!.animations).filter(
      (animation) => "object" in animation && animation.object === group,
    ).length;
    const { hasOptions, names } = await api.getGroupOptions(item);
    if (!hasOptions && animationCount === 0) {
      return null;
    }
    // Both of these are lost, so they're asked about together
    const animations = animationCount === 1 ? "animation" : `${animationCount} animations`;
    const optionNames = formatList(names.map((name) => `“${name}”`));
    const sentences = [
      hasOptions &&
        `Ungrouping removes the group’s ${names.length === 0 ? "options" : optionNames}, so what’s in it may move.`,
      animationCount > 0 &&
        `${hasOptions ? "It also" : "Ungrouping"} removes the group’s ${animations}.`,
      "What was in the group keeps its own options and animations.",
    ].filter((sentence) => sentence !== false);
    return {
      title: hasOptions ? "Ungroup and reset the group?" : "Ungroup and remove its animations?",
      message: sentences.join(" "),
      action: "Ungroup",
      isDestructive: true,
    };
  }

  /** Returns what an object should trade places with to go in front of others, or behind them. */
  private findReorderTarget(
    selected: SelectedObject,
    direction: 1 | -1,
    isAll: boolean,
  ): FoundItem | null {
    const { selection, session } = this.editor;
    const found = selection.findItem(selected);
    if (found === null || session === null) {
      return null;
    }
    const siblings = selection.getSiblings(selected.parents);
    let target: FoundItem | null = null;
    let next: FoundItem | null = found;
    do {
      const index: number = direction === 1 ? next.startIndex + next.count : next.startIndex - 1;
      next = findItem(session.runtime, siblings, index);
      next = next?.item.list === found.item.list ? next : null;
      target = next ?? target;
    } while (isAll && next !== null);
    return target;
  }

  /** Moves an object to where something else in the same list is. */
  private async move(selected: SelectedObject, target: FoundItem): Promise<void> {
    const { edits, selection } = this.editor;
    const { path, siblingCount } = selected;
    const { count, item, startIndex } = selection.findItem(selected)!;
    if (item.index === target.item.index) {
      return;
    }
    const newStartIndex =
      target.startIndex > startIndex ? target.startIndex + target.count - count : target.startIndex;
    const newIndex = newStartIndex + path.childIndices.at(-1)! - startIndex;
    await edits.send(() => api.moveItem(item, target.item.index), {
      isCorrect: ({ presentation }) =>
        getSiblingsAtPath(presentation, path).length === siblingCount,
      selection: [getSiblingPath(path, newIndex)],
    });
  }

  /** Finds the code for everything that's selected, or explains why there isn't any. */
  private findSelected(verb: string): EditableObject[] | null {
    const { messages, selection } = this.editor;
    const selections = selection.getAll();
    const objects = selections.flatMap((selected) => {
      const found = selection.findItem(selected);
      return found === null ? [] : [{ selected, found }];
    });
    if (objects.length < selections.length) {
      messages.showNote(
        selections.length === 1
          ? `This is part of a component or a library, so it can’t be ${verb} here.`
          : `Some of these are part of a component or a library, so they can’t be ${verb} here.`,
      );
      return null;
    }
    return objects.length === 0 ? null : objects;
  }

  /** Whether each object has code of its own, rather than sharing it, which explains if not. */
  private checkIsOwnCode(objects: EditableObject[], verb: string, isOnce = false): boolean {
    const shared = objects.find(({ found }) => found.count > 1 || (isOnce && found.listCount > 1));
    if (shared !== undefined) {
      const count = shared.found.count * (isOnce ? shared.found.listCount : 1);
      this.editor.messages.showNote(
        `The same code creates ${count} objects, so ${objects.length === 1 ? "this" : "these"} can’t be ${verb} on ${objects.length === 1 ? "its" : "their"} own.`,
      );
    }
    return shared === undefined;
  }
}

function getIndex({ selected }: EditableObject): number {
  return selected.path.childIndices.at(-1)!;
}

function getUniqueItems(objects: EditableObject[]): FoundItem[] {
  const founds = new Map(
    objects.map(({ found }) => [`${found.item.list}:${found.item.index}`, found]),
  );
  return [...founds.values()];
}

/**
 * Returns where a copy of each object will be. Copies go after the last object from the same list
 * in the code, in the same order, so there can be more than one place if there are several lists.
 */
function getCopyPaths(objects: EditableObject[]): ObjectPath[] {
  const byIndex = objects.toSorted((a, b) => getIndex(a) - getIndex(b));
  const getLast = ({ found: { item } }: EditableObject) =>
    getIndex(byIndex.findLast(({ found }) => found.item.list === item.list)!);
  const byCopyIndex = byIndex.toSorted((a, b) => getLast(a) - getLast(b));
  return objects.map((object) =>
    getSiblingPath(object.selected.path, getLast(object) + 1 + byCopyIndex.indexOf(object)),
  );
}

/** Joins things like “a, b, and c”. */
function formatList(items: string[]): string {
  return new Intl.ListFormat("en", { type: "conjunction" }).format(items);
}
