import type { CallExpression } from "@babel/types";

import { Api, HistoryState, ListItem, ListSite } from "../shared/protocol";
import { Located, withoutTypes } from "./ast";
import { getName } from "./bindings";
import { COMMA, getStartWithComments, getTrailingComment, isLastOnLine } from "./comments";
import { findDeclaration } from "./declarations";
import { EditorError } from "./EditorError";
import { getItemsCode, removeFromList, removeStatement } from "./listEdits";
import { isPresenterCall, PRESENTER } from "./presenterApi";
import { removeAnimations, removeImports, removeUnused } from "./removeUnused";
import { findRenamableVariable, renameVariable } from "./renaming";
import { findReferences } from "./scopes";
import { Draft, SlideCode } from "./SlideCode";
import { SlideFiles } from "./SlideFiles";
import { SourceModule, SourceModules } from "./SourceModules";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

/** Some of the items in one list in the code. */
export interface FoundList {
  readonly list: ListSite;
  readonly elements: Located[];
  readonly indices: number[];
}

/** Removes, moves, groups, and renames the items in lists of objects and slides. */
export class ListEditor {
  constructor(
    private readonly modules: SourceModules,
    private readonly slideCode: SlideCode,
    private readonly slideFiles: SlideFiles,
  ) {}

  /** Removes objects or slides, along with any code that was only for them. */
  async removeItems({ areSlides, items }: Request<"removeItems">): Promise<HistoryState> {
    const { lists, module } = findItems(this.slideCode, items);
    const draft = this.slideCode.createDraft(module);
    const removed = lists.flatMap(({ elements, indices }) => {
      const listItems = indices.map((index) => elements[index]!);
      removeFromList(draft.output, module.code, elements, listItems);
      return listItems;
    });
    const slideFiles = areSlides
      ? removed.flatMap((element) => this.slideFiles.findSlideFile(module, element) ?? [])
      : [];
    removeUnused(draft.output, module, removed, { areObjects: !areSlides });
    // A slide's own file goes too, unless something else still uses it. Undoing brings it back.
    const newCode = draft.output.toString();
    const kept: string[] = [];
    const deleted = [...new Set(slideFiles.map(({ module: slideModule }) => slideModule))].flatMap(
      (slideModule) => {
        const isImportedHere = [...module.imports].some(
          ([source, file]) =>
            file === slideModule.file &&
            (newCode.includes(`"${source}"`) || newCode.includes(`'${source}'`)),
        );
        const isUsedElsewhere =
          this.slideFiles.isImported(slideModule.file, module.file) ||
          this.modules
            .getAll()
            .some(
              (other) =>
                other.file !== module.file &&
                other.file !== slideModule.file &&
                [...other.imports.values()].includes(slideModule.file),
            );
        if (isImportedHere || isUsedElsewhere) {
          kept.push(this.slideFiles.getDisplayPath(slideModule.file));
          return [];
        }
        return [{ file: slideModule.file, before: slideModule.code, after: null }];
      },
    );
    const history = await this.slideCode.apply(draft, deleted);
    return kept.length === 0
      ? history
      : {
          ...history,
          note: `Removed the slide. Its code is still in ${kept.join(" and ")}, since other code uses it.`,
        };
  }

  /** Puts objects that are next to each other in a group, where the frontmost one was. */
  groupItems({ items }: Request<"groupItems">): Promise<HistoryState> {
    const { lists, module } = findItems(this.slideCode, items);
    const [{ elements, indices }, otherList] = lists as [FoundList, ...FoundList[]];
    if (otherList !== undefined) {
      throw new EditorError("Only objects in the same group can be grouped together.");
    }
    const grouped = indices.map((index) => elements[index]!);
    if (grouped.some(({ type }) => type === "SpreadElement")) {
      throw new EditorError("Objects that are made in a loop can't be grouped yet.");
    }
    const draft = this.slideCode.createDraft(module);
    const group = draft.imports.add(PRESENTER.package, PRESENTER.group);
    const { code } = module;
    const last = grouped.at(-1)!;
    const lastComment = getTrailingComment(code, last);
    const hasComma = lastComment !== null && lastComment.itemEnd > last.end;
    draft.output.update(
      getStartWithComments(code, last),
      lastComment?.end ?? last.end,
      `${group}([${getItemsCode(code, grouped)}])${hasComma ? "," : ""}`,
    );
    removeFromList(draft.output, module.code, elements, grouped.slice(0, -1));
    return this.slideCode.apply(draft);
  }

  /** Returns the name of the variable that an object is kept in, if it can be renamed here. */
  getItemName({ item }: Request<"getItemName">): { name: string | null } {
    const { element, module } = this.slideCode.getItem(item);
    return { name: findRenamableVariable(module, element)?.variable.name ?? null };
  }

  /** Renames the variable that an object is kept in, everywhere in its file. */
  renameItem({ item, name }: Request<"renameItem">): Promise<HistoryState> {
    const { element, module } = this.slideCode.getItem(item);
    const found = findRenamableVariable(module, element);
    if (found === null) {
      throw new EditorError("This object isn't kept in a variable that can be renamed here.");
    }
    const draft = this.slideCode.createDraft(module);
    renameVariable(draft.output, module, found, name);
    return this.slideCode.apply(draft);
  }

  /** Returns the names of the options that a group sets, which ungrouping removes. */
  getGroupOptions({ item }: Request<"getGroupOptions">): ReturnType<Api["getGroupOptions"]> {
    const { props } = this.findGroup(item);
    if (props === null) {
      return { hasOptions: false, names: [] };
    }
    const names =
      props.type === "ObjectExpression"
        ? props.properties.map((property) =>
            property.type === "ObjectProperty" && !property.computed ? getName(property.key) : null,
          )
        : [null];
    return { hasOptions: true, names: names.every((name) => name !== null) ? names : [] };
  }

  /** Finds the call that makes a group, along with the variable that it's kept in, if any. */
  private findGroup(item: ListItem) {
    const { element, module } = this.slideCode.getItem(item);
    const expression = withoutTypes(element);
    const variable = expression.type === "Identifier" ? expression : null;
    const declaration = variable === null ? null : findDeclaration(module, variable);
    const call = withoutTypes(
      (variable === null ? expression : declaration?.declarator.init) ?? element,
    ) as Located;
    const [objects, props] = (call.type === "CallExpression" ? call.arguments : []) as Located[];
    if (!isPresenterCall(module, call, PRESENTER.group) || objects?.type !== "ArrayExpression") {
      throw new EditorError("Only groups made with Group([…]) can be ungrouped here.");
    }
    const hasProps =
      props !== undefined &&
      props.type !== "NullLiteral" &&
      !(props.type === "ObjectExpression" && props.properties.length === 0);
    return {
      element,
      module,
      variable,
      declaration,
      call: call as Located<CallExpression>,
      objects,
      props: hasProps ? props : null,
    };
  }

  /** Puts a group's objects in its place, without the group's own options and animations. */
  ungroupItem({ item }: Request<"ungroupItem">): Promise<HistoryState> {
    const { call, declaration, element, module, objects, props, variable } = this.findGroup(item);
    const draft = this.slideCode.createDraft(module);
    const removed: Located[] = [];
    if (variable !== null) {
      if (declaration?.statement.type === "ExportNamedDeclaration") {
        throw new EditorError(
          "This group is exported, so other files could be using it. Ungroup it in the code.",
        );
      }
      if (declaration === null || declaration.declaration.declarations.length !== 1) {
        throw new EditorError("Only groups made with Group([…]) can be ungrouped here.");
      }
      const otherUses = findReferences(module, variable, variable);
      removed.push(...removeAnimations(draft.output, module, otherUses));
      const isUsed = otherUses.some(
        ({ end, start }) => !removed.some((node) => node.start <= start && node.end >= end),
      );
      if (isUsed) {
        throw new EditorError(
          "Other code uses this group, like to place something next to it, so ungrouping it would break that.",
        );
      }
    }
    const children = objects.elements as Located[];
    const { code } = module;
    if (children.length === 0) {
      removeFromList(draft.output, module.code, this.slideCode.getItem(item).elements, [element]);
    } else {
      const lineStart = code.lastIndexOf("\n", element.start) + 1;
      const indent = /^[^\S\n]*/.exec(code.slice(lineStart))![0];
      const itemsCode = getItemsCode(code, children, indent);
      const comma = COMMA.exec(code.slice(element.end));
      if (itemsCode.endsWith("\n") && comma !== null) {
        // The last object has a comma already
        const commaEnd = element.end + comma[0].length;
        draft.output.remove(commaEnd - 1, commaEnd);
      }
      const isFirstOnLine = code.slice(lineStart, element.start).trim() === "";
      const text = isFirstOnLine ? itemsCode.trimStart() : itemsCode;
      draft.output.update(
        element.start,
        element.end,
        isLastOnLine(code, element) ? text.trimEnd() : text,
      );
    }
    if (declaration !== null) {
      removeStatement(draft.output, module.code, declaration.statement);
    }
    // Only `Group` and the group's animations are gone, since what was in it is still used
    removeImports(draft.output, module, [
      call.callee as Located,
      ...(props === null ? [] : [props]),
      ...removed,
    ]);
    return this.slideCode.apply(draft);
  }

  moveItem({ index, item }: Request<"moveItem">): Promise<HistoryState> {
    return this.moveItems({ items: [item], index });
  }

  /**
   * Moves items in the same list next to each other, in the order that they're in, so that the
   * first one ends up at an index in the list, as one step.
   */
  moveItems({ index, items }: Request<"moveItems">): Promise<HistoryState> {
    const [first] = items;
    if (first === undefined) {
      throw new EditorError("Nothing is selected.");
    }
    if (items.some(({ list }) => list !== first.list)) {
      throw new EditorError("Only objects in the same group can be moved together.");
    }
    const { elements, module } = this.slideCode.getItem(first);
    const indices = [...new Set(items.map((item) => item.index))].sort((a, b) => a - b);
    // Each one is found the same way, which says if the code has changed since
    const moving = indices.map(
      (other) => this.slideCode.getItem({ ...first, index: other }).element,
    );
    const staying = elements.filter((element) => !moving.includes(element));
    const position = Math.max(0, Math.min(index, staying.length));
    const newOrder = staying.toSpliced(position, 0, ...moving);
    const draft = this.slideCode.createDraft(module);
    reorderList(draft, elements, newOrder);
    return this.slideCode.apply(draft);
  }
}

/** Finds the code for several items, by the lists that they're in, from back to front. */
export function findItems(
  slideCode: SlideCode,
  items: ListItem[],
): { module: SourceModule; lists: FoundList[] } {
  const found = items.map((item) => ({ ...slideCode.getItem(item), item }));
  const [first] = found;
  if (first === undefined) {
    throw new EditorError("Nothing is selected.");
  }
  if (found.some(({ module }) => module !== first.module)) {
    throw new EditorError(
      "These are in different files, so they can only be changed one at a time.",
    );
  }
  const lists = [...new Set(items.map(({ list }) => list))].map((list): FoundList => {
    const inList = found.filter(({ item }) => item.list === list);
    const indices = new Set(inList.map(({ item }) => item.index));
    return {
      list,
      elements: inList[0]!.elements,
      indices: [...indices].sort((a, b) => a - b),
    };
  });
  return { module: first.module, lists };
}

/**
 * Puts a list's items in a new order. Only what's in each place changes, so that commas and blank
 * lines stay where they are, and comments go with the items that they're about.
 */
function reorderList({ module, output }: Draft, elements: Located[], newOrder: Located[]): void {
  const { code } = module;
  // Comments at the ends of lines go with their items, if every item has a line of its own
  const trailing = elements.map((element) => getTrailingComment(code, element));
  const isOneEach = elements.every((element) => isLastOnLine(code, element));
  // Only what's in each place changes, so that commas and blank lines stay where they are
  for (const [position, element] of elements.entries()) {
    const moved = newOrder[position]!;
    if (moved === element) {
      continue;
    }
    const text = code.slice(getStartWithComments(code, moved), moved.end);
    output.update(getStartWithComments(code, element), element.end, text);
    const comment = trailing[position];
    const movedComment = trailing[elements.indexOf(moved)];
    if (!isOneEach || comment?.text === movedComment?.text) {
      continue;
    }
    if (comment) {
      output.remove(comment.start, comment.end);
    }
    const commentEnd =
      comment?.itemEnd ?? /^[^\S\n]*,?/.exec(code.slice(element.end))![0].length + element.end;
    if (movedComment) {
      output.appendLeft(commentEnd, ` ${movedComment.text}`);
    }
  }
}
