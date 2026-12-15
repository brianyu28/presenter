import { existsSync, readFileSync } from "fs";
import path from "path";

import type { CallExpression, ObjectProperty } from "@babel/types";
import MagicString from "magic-string";

import {
  Api,
  Change,
  Clip,
  ColorValue,
  ComponentCall,
  ComponentOption,
  HistoryState,
  ListItem,
  ListSite,
  ListValue,
  OptionPath,
  OptionType,
  SiteId,
  StaticValue,
} from "../shared/protocol";
import { getVariables, Located, Node, walk, withoutTypes } from "./ast";
import { findBinding, getDeclaredNames, getName } from "./bindings";
import {
  applyChanges,
  getItemsCode,
  getStartWithComments,
  getTrailingComment,
  getPascalCase,
  getUnusedName,
  insertAfterItem,
  insertIntoList,
  addProperties,
  removeFromList,
  removeStatement,
} from "./codeEdits";
import { copyItem, pasteItem } from "./clipboard";
import { ComponentCatalog, ComponentSource, Option } from "./ComponentCatalog";
import { EditorError } from "./EditorError";
import { findDeclaration, findGroupChildren, getRootIdentifier } from "./declarations";
import { findReferences, removeAnimations, removeImports, removeUnused } from "./removeUnused";
import { getListCode, getListValue, isListValue } from "./listOptions";
import { findRenamableVariable, renameVariable } from "./renaming";
import {
  addSlideProperty,
  Draft,
  getMostCommon,
  getStatement,
  getStatementStart,
  getVariableName,
  SlideCode,
} from "./SlideCode";
import { FileChange } from "./SourceEditor";
import { SourceFiles } from "./SourceFiles";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";
import { getStaticValue } from "./traceProperties";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

/** Some of the items in one list in the code. */
interface FoundList {
  readonly list: ListSite;
  readonly elements: Located[];
  readonly indices: number[];
}

interface NewObject {
  /** The function that makes it, to name its variable after */
  readonly componentName: string;
  /** Where the object is in what the function returns, or null if it's the object itself */
  readonly resultKey: string | null;
  /** Makes the code, which can add constants that it needs before it */
  readonly createCode: (
    draft: Draft,
    addConstant: (name: string, code: string) => string,
  ) => string;
}

const IMAGE_FILE = /\.(avif|gif|jpe?g|png|svg|webp)$/i;

/** Adds, removes, and configures slides and objects by changing the code that creates them. */
export class SlideEditor {
  constructor(
    private readonly modules: SourceModules,
    private readonly files: SourceFiles,
    private readonly slideCode: SlideCode,
    private readonly catalog: ComponentCatalog,
  ) {}

  // Components

  getComponentCalls({ sites }: Request<"getComponentCalls">): ComponentCall[] {
    return sites.flatMap((site) => {
      const { call, module } = this.slideCode.getCall(site);
      const options = this.catalog.getCallOptions(module.file, call.start, call.end);
      const name = getCalleeName(call.callee);
      return options === null || name === null
        ? []
        : [{ site, name, options: options.map((option) => describeOption(module, call, option)) }];
    });
  }

  setOption({ path: optionPath, site, value }: Request<"setOption">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(site);
    const option = this.catalog
      .getCallOptions(module.file, call.start, call.end)
      ?.find((other) => other.path.join() === optionPath.join());
    if (option === undefined) {
      throw new EditorError("This can't be changed here.");
    }

    const draft = this.slideCode.createDraft(module);
    const [index, key] = option.path;
    const args = call.arguments as Located[];
    const argument = args[index];
    const existing = findOptionValue(call, option.path);
    const text = getOptionCode(
      draft,
      option.type,
      value,
      existing,
      existing?.node.start ?? argument?.start ?? call.start,
    );
    if (existing !== null) {
      const shorthand = existing.shorthand === null ? "" : `${existing.shorthand}: `;
      draft.output.update(existing.node.start, existing.node.end, shorthand + text);
    } else if (argument !== undefined && key === undefined) {
      draft.output.update(argument.start, argument.end, text);
    } else if (argument !== undefined && key !== undefined) {
      const { end, start, type } = withoutTypes(argument);
      const isEmpty =
        type === "NullLiteral" || module.code.slice(argument.start, argument.end) === "undefined";
      if (isEmpty) {
        draft.output.update(argument.start, argument.end, `{ ${key}: ${text} }`);
      } else {
        addProperties(draft.output, module, {
          type: "add-properties",
          module: module.key,
          target: type === "ObjectExpression" ? "object" : "expression",
          start,
          end,
          path: [],
          properties: [{ key, text }],
        });
      }
    } else {
      const skipped = Array<string>(index - args.length).fill("undefined");
      const items = [...skipped, key === undefined ? text : `{ ${key}: ${text} }`];
      insertIntoArguments(draft, call, items);
    }
    return this.slideCode.apply(draft);
  }

  // Objects

  addObject({ component, placement, slide }: Request<"addObject">): Promise<HistoryState> {
    const source = this.catalog.getComponent(component);
    const createCode = (draft: Draft) => {
      const callee = this.importComponent(draft, source);
      const args = this.catalog.createArguments(source, { placement, title: null }, (name) =>
        draft.imports.add("presenter", name),
      );
      return `${callee}(${args})`;
    };
    const componentName = source.name.split(".").at(-1)!;
    return this.insertObjects(slide, [{ componentName, resultKey: source.resultKey, createCode }]);
  }

  addImage({ data, name, placement, slide }: Request<"addImage">): Promise<HistoryState> {
    if (!IMAGE_FILE.test(name)) {
      throw new EditorError("This kind of image can't be added.");
    }
    let file: string;
    let isNew = false;
    let contents: Buffer | null = null;
    if (data === null) {
      const publicDirectory = path.join(this.files.root, "public");
      file = path.resolve(publicDirectory, name);
      if (path.relative(publicDirectory, file).startsWith("..") || !existsSync(file)) {
        throw new EditorError(`There isn't an image called ${name}.`);
      }
    } else {
      contents = Buffer.from(data, "base64");
      ({ file, isNew } = this.getImageFile(path.basename(name), contents));
    }
    const imagePath = path
      .relative(path.join(this.files.root, "public"), file)
      .split(path.sep)
      .join("/");
    const { height, width, x, y } = placement;
    const createCode = ({ imports }: Draft) =>
      `${imports.add("presenter", "Image")}({
        imagePath: ${JSON.stringify(imagePath)},
        anchor: ${imports.add("presenter", "Anchor")}.CENTER,
        x: ${x}, y: ${y}, width: ${width}, height: ${height},
      })`;
    return this.insertObjects(
      slide,
      [{ componentName: "Image", resultKey: null, createCode }],
      isNew && contents !== null ? [{ file, before: null, after: contents }] : [],
    );
  }

  duplicateObjects({ objects }: Request<"duplicateObjects">): Promise<HistoryState> {
    const { lists, module } = this.findItems(objects.map(({ item }) => item));
    const draft = this.slideCode.createDraft(module);
    const changes = new Map(objects.map(({ changes, item }) => [getItemKey(item), changes]));
    // Parts of the same component are copied along with it, once
    const copiedNames = new Map<string, string>();
    for (const { elements, indices, list } of lists) {
      const items = indices.map((index) => elements[index]!);
      if (items.some(({ type }) => type === "SpreadElement")) {
        throw new EditorError(
          "This is created along with other objects, so it can only be duplicated in the code.",
        );
      }
      const copies = indices.map((index) =>
        this.duplicateValue(
          draft,
          elements[index]!,
          changes.get(getItemKey({ list, index })) ?? [],
          copiedNames,
        ),
      );
      insertAfterItem(draft.output, module.code, items.at(-1)!, copies);
    }
    return this.slideCode.apply(draft);
  }

  copyObjects({ items }: Request<"copyObjects">): Clip[] {
    const { lists, module } = this.findItems(items);
    return lists.flatMap(({ elements, indices }) =>
      indices.map((index) => copyItem(module, elements[index]!)),
    );
  }

  pasteObjects({ clips, slide }: Request<"pasteObjects">): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(slide);
    const { statement } = this.slideCode.findList(module, call, "objects");
    const position = getStatementStart(module, statement);
    // Checks that they can be pasted before anything is changed
    clips.forEach((clip) => pasteItem(module, clip, (_, name) => name, { position }));
    return this.insertObjects(
      slide,
      clips.map((clip) => ({
        componentName: clip.label,
        resultKey: null,
        createCode: ({ imports }, addConstant) =>
          pasteItem(module, clip, (source, name) => imports.add(source, name), {
            addConstant,
            position,
          }),
      })),
    );
  }

  // Slides

  addSlide({ after, component, title }: Request<"addSlide">): Promise<HistoryState> {
    const { element, module } = this.slideCode.getItem(after);
    const draft = this.slideCode.createDraft(module);
    if (component !== null) {
      const source = this.catalog.getComponent(component);
      const callee = this.importComponent(draft, source);
      const args = this.catalog.createArguments(
        source,
        { placement: null, title: title || "Title" },
        (name) => draft.imports.add("presenter", name),
      );
      insertAfterItem(draft.output, module.code, element, [`${callee}(${args})`]);
      return this.slideCode.apply(draft);
    }

    const { directory, extension, isDefault } = this.getSlideStyle(module);
    // A slide called “Slide” needs a name that's different from the function
    const pascalTitle = getPascalCase(title);
    const baseName =
      pascalTitle === "Slide"
        ? "NewSlide"
        : `${pascalTitle || "New"}Slide`.replace(/SlideSlide$/, "Slide");
    const { file, name } = getNewFile(module, directory, baseName, extension, ["Slide"]);
    const definition = `Slide({
      title: ${JSON.stringify(title || "New Slide")},
      objects: [],
    });`;
    const code = [
      `import { Slide } from ${JSON.stringify(this.getSlideSource(module))};\n\n`,
      isDefault
        ? `const slide = ${definition}\n\nexport default slide;\n`
        : `export const ${name} = ${definition}\n`,
    ].join("");
    this.addSlideFile(draft, element, file, isDefault ? "default" : name);
    return this.slideCode.apply(draft, [{ file, before: null, after: code }]);
  }

  duplicateSlide({ item }: Request<"duplicateSlide">): Promise<HistoryState> {
    const { element, module } = this.slideCode.getItem(item);
    const draft = this.slideCode.createDraft(module);
    const source = this.findSlideFile(module, element);
    if (source === null) {
      insertAfterItem(draft.output, module.code, element, [this.duplicateValue(draft, element)]);
      return this.slideCode.apply(draft);
    }

    // A copy of the slide's file can be changed without affecting the original
    const { exportName, module: slideModule } = source;
    const { dir, ext, name: originalName } = path.parse(slideModule.file);
    const { file } = getNewFile(module, dir, originalName, ext);
    const output = new MagicString(slideModule.code);
    const newExportName =
      exportName === "default"
        ? "default"
        : getUnusedName(
            module,
            exportName,
            getUnusedName(slideModule, exportName) === exportName ? [] : [exportName],
          );
    if (exportName !== "default") {
      walk(slideModule.ast.program, (node) => {
        if (node.type === "Identifier" && node.name === exportName) {
          const { start } = node as Located;
          output.update(start, start + exportName.length, newExportName);
        }
      });
    }
    this.addSlideFile(draft, element, file, newExportName);
    return this.slideCode.apply(draft, [{ file, before: null, after: output.toString() }]);
  }

  // Lists

  /** Removes objects or slides, along with any code that was only for them. */
  async removeItems({ items }: Request<"removeItems">): Promise<HistoryState> {
    const { lists, module } = this.findItems(items);
    const draft = this.slideCode.createDraft(module);
    const removed = lists.flatMap(({ elements, indices }) => {
      const listItems = indices.map((index) => elements[index]!);
      removeFromList(draft.output, module.code, elements, listItems);
      return listItems;
    });
    const slideFile = this.findSlideFile(module, removed[0]!);
    removeUnused(draft.output, module, removed, { areObjects: true });
    const history = await this.slideCode.apply(draft);
    const isUsed = this.modules
      .getAll()
      .some(
        (other) =>
          other.file !== module.file &&
          [...other.imports.values()].includes(slideFile?.module.file!),
      );
    return slideFile === null || isUsed
      ? history
      : {
          ...history,
          note: `Removed the slide. Its code is still in ${this.getDisplayPath(slideFile.module.file)}.`,
        };
  }

  /** Finds the code for several items, by the lists that they're in, from back to front. */
  private findItems(items: ListItem[]): { module: SourceModule; lists: FoundList[] } {
    const found = items.map((item) => ({ ...this.slideCode.getItem(item), item }));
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

  /** Puts objects that are next to each other in a group, where the frontmost one was. */
  groupItems({ items }: Request<"groupItems">): Promise<HistoryState> {
    const { lists, module } = this.findItems(items);
    const [{ elements, indices }, otherList] = lists as [FoundList, ...FoundList[]];
    if (otherList !== undefined) {
      throw new EditorError("Only objects in the same group can be grouped together.");
    }
    const grouped = indices.map((index) => elements[index]!);
    if (grouped.some(({ type }) => type === "SpreadElement")) {
      throw new EditorError("Objects that are made in a loop can't be grouped yet.");
    }
    const draft = this.slideCode.createDraft(module);
    const group = draft.imports.add("presenter", "Group");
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
    if (call.type !== "CallExpression" || objects?.type !== "ArrayExpression") {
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
      const otherUses = findReferences(module, variable).filter(
        ({ start }) => start !== variable.start,
      );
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
    const texts = children.map((child) => code.slice(getStartWithComments(code, child), child.end));
    if (texts.length === 0) {
      removeFromList(draft.output, module.code, this.slideCode.getItem(item).elements, [element]);
    } else {
      const lineStart = code.lastIndexOf("\n", element.start) + 1;
      const indent = /^[^\S\n]*/.exec(code.slice(lineStart))![0];
      const hasComments = texts.some((text) => /\/[/*]/.test(text));
      // Comments start on a line of their own, so that they stay with the objects that they're for
      const isOnOwnLine = code.slice(lineStart, element.start).trim() === "";
      const start = hasComments && !isOnOwnLine ? `\n${indent}` : "";
      draft.output.update(
        element.start,
        element.end,
        start + texts.join(hasComments ? `,\n${indent}` : ", "),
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
    const { elements, module } = this.slideCode.getItem(item);
    const draft = this.slideCode.createDraft(module);
    const newOrder = elements.toSpliced(item.index, 1).toSpliced(index, 0, elements[item.index]!);
    const { code } = module;
    // Comments at the ends of lines go with their items, if every item has a line of its own
    const trailing = elements.map((element) => getTrailingComment(code, element));
    const isOneEach = elements.every((element) =>
      /^[^\S\n]*(,[^\S\n]*)?(\/\/[^\n]*|\/\*.*?\*\/[^\S\n]*)?(\n|$)/.test(code.slice(element.end)),
    );
    // Only what's in each place changes, so that commas and blank lines stay where they are
    for (const [position, element] of elements.entries()) {
      const moved = newOrder[position]!;
      if (moved === element) {
        continue;
      }
      const text = code.slice(getStartWithComments(code, moved), moved.end);
      draft.output.update(getStartWithComments(code, element), element.end, text);
      const comment = trailing[position];
      const movedComment = trailing[elements.indexOf(moved)];
      if (!isOneEach || comment?.text === movedComment?.text) {
        continue;
      }
      if (comment) {
        draft.output.remove(comment.start, comment.end);
      }
      const commentEnd =
        comment?.itemEnd ?? /^[^\S\n]*,?/.exec(code.slice(element.end))![0].length + element.end;
      if (movedComment) {
        draft.output.appendLeft(commentEnd, ` ${movedComment.text}`);
      }
    }
    return this.slideCode.apply(draft);
  }

  // Code

  private getDisplayPath(file: string): string {
    return path.relative(this.files.root, file);
  }

  /** Adds objects to the end of a slide's objects, so that they're in front of the others. */
  private insertObjects(
    slide: SiteId,
    objects: NewObject[],
    otherFiles: FileChange[] = [],
  ): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(slide);
    const draft = this.slideCode.createDraft(module);
    const { code } = module;
    const { list, statement } = this.slideCode.findList(module, call, "objects");
    const position = getStatementStart(module, statement);
    const indent = /[^\S\n]*$/.exec(code.slice(0, position))![0];

    const names: string[] = [];
    const addConstant = (baseName: string, value: string) => {
      const name = getUnusedName(module, baseName, [...names, ...draft.imports.addedNames]);
      names.push(name);
      draft.output.appendLeft(position, `const ${name} = ${value};\n\n${indent}`);
      return name;
    };
    const items = objects.map(({ componentName, createCode, resultKey }) => {
      const name = addConstant(getVariableName(componentName), createCode(draft, addConstant));
      return resultKey === null ? name : `${name}.${resultKey}`;
    });
    if (list !== null) {
      insertIntoList(draft.output, code, list.elements as Located[], items, list.start + 1);
    } else {
      addSlideProperty(draft, call, `objects: [${items.join(", ")}]`);
    }
    return this.slideCode.apply(draft, otherFiles);
  }

  /**
   * Returns code for another copy of a list's item, after adding anything that it needs. Variables
   * that were already copied are used again, by the names that they have in `copiedNames`.
   */
  private duplicateValue(
    draft: Draft,
    element: Located,
    changes: Change[] = [],
    copiedNames = new Map<string, string>(),
  ): string {
    const { module, output } = draft;
    const { code } = module;
    const root = getRootIdentifier(element);
    if (root === null) {
      return getChangedCode(draft, element, [
        ...changes,
        ...this.copyChildren(draft, element, copiedNames),
      ]);
    }
    const suffix = code.slice(root.end, element.end);
    const copiedName = copiedNames.get(root.name);
    if (copiedName !== undefined) {
      return copiedName + suffix;
    }
    const declaration = findDeclaration(module, root);
    if (declaration === null) {
      return this.duplicateImported(draft, element, root, copiedNames) + suffix;
    }
    const { declarator, statement } = declaration;
    const init = declarator.init as Located;
    const name = getUnusedName(module, root.name, copiedNames.values());
    copiedNames.set(root.name, name);
    // Objects in a group are copied too, so that the copy can be changed on its own
    const childChanges = this.copyChildren(draft, init, copiedNames);
    const value = getChangedCode(draft, init, [...changes, ...childChanges]);
    const { typeAnnotation } = declarator.id as { typeAnnotation?: Located | null };
    const type = typeAnnotation ? code.slice(typeAnnotation.start, typeAnnotation.end) : "";
    const indent = /[^\S\n]*$/.exec(code.slice(0, statement.start))![0];
    const end = getTrailingComment(code, statement)?.end ?? statement.end;
    output.appendLeft(end, `\n\n${indent}const ${name}${type} = ${value};`);
    return name + suffix;
  }

  /**
   * Returns changes that make a copy use copies of the objects in it, for a group or a slide, so
   * that changing the copy doesn't change the original.
   */
  private copyChildren(draft: Draft, node: Located, copiedNames: Map<string, string>): Change[] {
    const { key } = draft.module;
    if (node.type === "CallExpression" && getCalleeName(node.callee) === "Slide") {
      return this.copySlideObjects(draft, node, copiedNames);
    }
    return findGroupChildren(node).flatMap((child): Change[] => {
      const root = getRootIdentifier(child);
      if (root === null || findDeclaration(draft.module, root) === null) {
        return [];
      }
      const name = this.duplicateValue(draft, root, [], copiedNames);
      return [{ type: "replace", module: key, start: root.start, end: root.end, text: name }];
    });
  }

  /** Returns changes that make a slide's copy use copies of its objects, in its animations too. */
  private copySlideObjects(
    draft: Draft,
    call: Located<CallExpression>,
    copiedNames: Map<string, string>,
  ): Change[] {
    const { key } = draft.module;
    const [options] = call.arguments;
    const objects =
      options?.type === "ObjectExpression"
        ? options.properties.find(
            (property) => property.type === "ObjectProperty" && getName(property.key) === "objects",
          )
        : undefined;
    const list = objects?.type === "ObjectProperty" ? objects.value : null;
    if (list?.type !== "ArrayExpression") {
      return [];
    }
    const names = new Map<string, string>();
    for (const element of list.elements as Located[]) {
      const item = element.type === "SpreadElement" ? (element.argument as Located) : element;
      const root = getRootIdentifier(item);
      if (root !== null && !names.has(root.name) && findDeclaration(draft.module, root) !== null) {
        names.set(root.name, this.duplicateValue(draft, root, [], copiedNames));
      }
    }
    return getVariables(call).flatMap((variable): Change[] => {
      const name = names.get(variable.name);
      return name === undefined
        ? []
        : [{ type: "replace", module: key, start: variable.start, end: variable.end, text: name }];
    });
  }

  /**
   * Copies an object that's defined in another file into this one, and returns its new name. Other
   * slides use the same one, so changing it wouldn't change only the copy.
   */
  private duplicateImported(
    draft: Draft,
    element: Located,
    root: Located<Extract<Node, { type: "Identifier" }>>,
    copiedNames: Map<string, string>,
  ): string {
    const { imports, module, output } = draft;
    const binding = findBinding(this.modules, module, root, root.name);
    if (binding.type !== "constant" || binding.module === module || binding.accesses.length > 0) {
      throw new EditorError(
        "This object’s code is shared with other things, so it can only be duplicated in the code.",
      );
    }
    const statement = getStatement(module, element);
    const position = getStatementStart(module, statement);
    const indent = /[^\S\n]*$/.exec(module.code.slice(0, position))![0];
    const addConstant = (baseName: string, value: string) => {
      const name = getUnusedName(module, baseName, [
        ...copiedNames.values(),
        ...imports.addedNames,
      ]);
      copiedNames.set(name, name);
      output.appendLeft(position, `const ${name} = ${value};\n\n${indent}`);
      return name;
    };
    const clip = copyItem(binding.module, binding.node);
    const value = pasteItem(module, clip, (source, name) => imports.add(source, name), {
      addConstant,
    });
    const name = addConstant(getVariableName(root.name), value);
    copiedNames.set(root.name, name);
    return name;
  }

  /** Imports a component if it needs to be, and returns code for the function to call. */
  private importComponent({ imports, module }: Draft, component: ComponentSource): string {
    const { exportPath, isPackage, source } = component;
    const [exportName = "", ...members] = exportPath;
    if (source === module.file) {
      return component.name;
    }
    const specifier = isPackage ? source : getImportPath(module, source);
    return [imports.add(specifier, exportName), ...members].join(".");
  }

  private addSlideFile(
    { imports, module, output }: Draft,
    element: Located,
    file: string,
    exportName: string,
  ): void {
    const name = imports.add(getImportPath(module, file), exportName);
    insertAfterItem(output, module.code, element, [name]);
  }

  /** Returns the file that a slide is in, if it has one of its own, following re-exports. */
  private findSlideFile(
    module: SourceModule,
    element: Located,
  ): { module: SourceModule; exportName: string } | null {
    if (element.type !== "Identifier") {
      return null;
    }
    const binding = findBinding(this.modules, module, element, element.name);
    if (binding.type !== "constant" || binding.module === module) {
      return null;
    }
    const slideModule = binding.module;
    if (this.files.getLibraryName(slideModule.file) !== null) {
      return null;
    }
    const exportName = findExportName(slideModule, binding.name);
    return exportName === null ? null : { module: slideModule, exportName };
  }

  /** Works out how to write a new slide based on how a presentation's other slides are written. */
  private getSlideStyle(module: SourceModule) {
    const slides = module.ast.program.body.flatMap((statement) => {
      const source =
        statement.type === "ImportDeclaration" &&
        /slide/i.test(statement.source.value) &&
        this.modules.getImport(module, statement.source.value);
      return source && this.files.getLibraryName(source.file) === null
        ? [
            {
              file: source.file,
              isDefault: statement.specifiers[0]?.type === "ImportDefaultSpecifier",
            },
          ]
        : [];
    });
    const defaultCount = slides.filter(({ isDefault }) => isDefault).length;
    return {
      directory:
        getMostCommon(slides.map(({ file }) => path.dirname(file))) ??
        path.join(path.dirname(module.file), "slides"),
      extension: path.extname(module.file),
      isDefault: defaultCount > slides.length / 2,
    };
  }

  /** Returns where a presentation's slides usually import `Slide` from. */
  private getSlideSource(module: SourceModule): string {
    const sources = this.modules
      .getAll()
      .filter(({ file }) => this.files.getLibraryName(file) === null && file !== module.file)
      .flatMap(({ ast }) => ast.program.body)
      .flatMap((statement) =>
        statement.type === "ImportDeclaration" &&
        !statement.source.value.startsWith(".") &&
        statement.specifiers.some(
          (specifier) =>
            specifier.type === "ImportSpecifier" && getName(specifier.imported) === "Slide",
        )
          ? [statement.source.value]
          : [],
      );
    return getMostCommon(sources) ?? this.catalog.findPackageWith("Slide") ?? "presenter";
  }

  /** Returns where to save an image, which is where it already is if the presentation has it. */
  private getImageFile(name: string, contents: Buffer): { file: string; isNew: boolean } {
    const { ext, name: baseName } = path.parse(name.replace(/[^\w.-]+/g, "-"));
    for (let number = 1; ; number++) {
      const suffix = number === 1 ? "" : `-${number}`;
      const file = path.join(this.files.root, "public", `${baseName}${suffix}${ext}`);
      if (!existsSync(file)) {
        return { file, isNew: true };
      }
      if (readFileSync(file).equals(contents)) {
        return { file, isNew: false };
      }
    }
  }
}

// Options

interface OptionValueNode {
  readonly node: Located;
  readonly shorthand: string | null;
}

/** Returns the code in a call that sets an option. */
function findOptionValue(
  call: Located<CallExpression>,
  [index, key]: OptionPath,
): OptionValueNode | null {
  const argument = call.arguments[index] as Located | undefined;
  if (argument === undefined) {
    return null;
  }
  if (key === undefined) {
    const isUnset = argument.type === "Identifier" && argument.name === "undefined";
    return isUnset ? null : { node: argument, shorthand: null };
  }
  const props = withoutTypes(argument);
  const property =
    props.type === "ObjectExpression"
      ? props.properties.findLast(
          (candidate): candidate is ObjectProperty =>
            candidate.type === "ObjectProperty" &&
            !candidate.computed &&
            getName(candidate.key) === key,
        )
      : undefined;
  return property === undefined
    ? null
    : { node: property.value as Located, shorthand: property.shorthand ? key : null };
}

function describeOption(
  module: SourceModule,
  call: Located<CallExpression>,
  option: Option,
): ComponentOption {
  const existing = findOptionValue(call, option.path);
  if (existing === null) {
    return { ...option, text: null, value: null };
  }
  const node = withoutTypes(existing.node);
  const { end, start } = node;
  const value =
    option.type.kind === "color"
      ? getColor(node)
      : option.type.kind === "choice"
        ? getChoice(node, option.type)
        : option.type.kind === "list"
          ? getListValue(node, option.type.item)
          : (getStaticValue(node) ?? null);
  const isIndented = typeof value === "string" && getIndentedText(node, value) !== null;
  return {
    ...option,
    text: module.code.slice(start, end),
    value: isIndented ? getIndentedText(node, value) : value,
  };
}

/** Returns code for an option's value, in the same form as the code it's replacing. */
function getOptionCode(
  { imports, module }: Draft,
  type: OptionType,
  value: StaticValue | ColorValue | ListValue,
  existing: OptionValueNode | null,
  at: number,
): string {
  if (type.kind === "list") {
    if (!isListValue(value, type.item)) {
      throw new EditorError("This list can only have the values that its type allows.");
    }
    const lineStart = module.code.lastIndexOf("\n", at) + 1;
    return getListCode(value, type.item, /^\s*/.exec(module.code.slice(lineStart))![0]);
  }
  if (Array.isArray(value) && value.some((part) => typeof part === "object" && part !== null)) {
    throw new EditorError("This can't be changed here.");
  }
  if (typeof value === "object" && value !== null && "red" in value) {
    const { alpha, blue, green, red } = value;
    const channels = [red, green, blue, ...(alpha === 1 ? [] : [alpha * 255])];
    const hex = channels.map((channel) => Math.round(channel).toString(16).padStart(2, "0"));
    return `${imports.add("presenter", "Color")}("#${hex.join("")}")`;
  }
  if (type.kind === "choice") {
    const constant = type.choices.find((choice) => choice.value === value)?.constant;
    if (constant) {
      return `${imports.add("presenter", constant.name)}.${constant.member}`;
    }
  }
  if (typeof value !== "string" || !value.includes("\n")) {
    return JSON.stringify(value);
  }

  if (type.kind === "text") {
    return JSON.stringify(value.split("\n").map((line) => (line === "" ? [] : [line])));
  }
  const escaped = value.replace(/[\\`]|\$\{/g, "\\$&");
  const node = existing && withoutTypes(existing.node);
  if (node && getIndentedText(node, String(getStaticValue(node))) !== null) {
    const lineStart = module.code.lastIndexOf("\n", node.start) + 1;
    const indent = /^\s*/.exec(module.code.slice(lineStart))![0];
    const lines = escaped.split("\n").map((line) => (line === "" ? "" : `${indent}  ${line}`));
    return `\`\n${lines.join("\n")}\n${indent}\``;
  }
  return `\`${escaped}\``;
}

/** Returns text without the indentation that's only there to make the code line up. */
function getIndentedText(node: Node, text: string): string | null {
  if (node.type !== "TemplateLiteral" || !/^\n/.test(text)) {
    return null;
  }
  const lines = text
    .replace(/^\n/, "")
    .replace(/\n[^\S\n]*$/, "")
    .split("\n");
  const indents = lines
    .filter((line) => line.trim() !== "")
    .map((line) => /^\s*/.exec(line)![0].length);
  const indent = Math.min(...indents, Infinity);
  return lines.map((line) => line.slice(Math.min(indent, line.length))).join("\n");
}

function getChoice(
  node: Located,
  { choices }: Extract<OptionType, { kind: "choice" }>,
): string | number | null {
  const member = node.type === "MemberExpression" ? getName(node.property) : null;
  const value = getStaticValue(node);
  return (
    choices.find((choice) => choice.value === value || choice.constant?.member === member)?.value ??
    null
  );
}

/** Returns a color that's written out in full, like `Color("#2f7de1")`. */
function getColor(node: Located): ColorValue | null {
  if (node.type !== "CallExpression" || getCalleeName(node.callee) !== "Color") {
    return null;
  }
  const values = node.arguments.map((argument) => getStaticValue(argument));
  const [first] = values;
  if (typeof first === "string") {
    const digits = first.replace("#", "");
    const hex = digits.length < 6 ? digits.replace(/./g, "$&$&") : digits;
    const channels = hex.match(/../g)?.map((pair) => parseInt(pair, 16)) ?? [];
    const [red, green, blue, alpha = 255] = channels;
    return red === undefined || green === undefined || blue === undefined || channels.some(isNaN)
      ? null
      : { red, green, blue, alpha: alpha / 255 };
  }
  const [red, green, blue, alpha = 1] = values;
  return [red, green, blue, alpha].every((value) => typeof value === "number")
    ? ({ red, green, blue, alpha } as ColorValue)
    : null;
}

function insertIntoArguments(
  { module, output }: Draft,
  call: Located<CallExpression>,
  items: string[],
): void {
  const lastArgument = call.arguments.at(-1) as Located | undefined;
  if (lastArgument === undefined) {
    output.appendLeft(call.end - 1, items.join(", "));
  } else {
    insertAfterItem(output, module.code, lastArgument, items);
  }
}

/** Returns code with changes made to it, unless some of them are to code outside of it. */
/** Returns the name that a module exports one of its constants as. */
function findExportName(module: SourceModule, name: string): string | null {
  for (const statement of module.ast.program.body) {
    if (
      statement.type === "ExportDefaultDeclaration" &&
      statement.declaration.type === "Identifier" &&
      statement.declaration.name === name
    ) {
      return "default";
    }
    if (statement.type === "ExportNamedDeclaration" && statement.source == null) {
      if (statement.declaration && getDeclaredNames(statement).includes(name)) {
        return name;
      }
      const specifier = statement.specifiers.find(
        (other) => other.type === "ExportSpecifier" && other.local.name === name,
      );
      if (specifier?.type === "ExportSpecifier") {
        return getName(specifier.exported);
      }
    }
  }
  return null;
}

function getChangedCode({ imports, module }: Draft, node: Located, changes: Change[]): string {
  const { code, key } = module;
  const isInside = (change: Change) =>
    change.module === key &&
    (change.type === "import" || (change.start >= node.start && change.end <= node.end));
  // Changes for the copy are planned for the original, so they're left out if they're elsewhere
  const insideChanges = changes.every(isInside)
    ? changes
    : changes.filter(
        (change) => change.type === "replace" && isInside(change) && !change.text.includes("("),
      );
  if (insideChanges.length === 0) {
    return code.slice(node.start, node.end);
  }
  const output = new MagicString(code);
  applyChanges(output, imports, module, insideChanges);
  return output.slice(node.start, node.end);
}

function getItemKey({ index, list }: ListItem): string {
  return `${list}:${index}`;
}

// Names

/** Returns a file that doesn't exist yet, and whose name nothing in a module uses. */
function getNewFile(
  module: SourceModule,
  directory: string,
  baseName: string,
  extension: string,
  takenNames: string[] = [],
): { file: string; name: string } {
  let name = getUnusedName(module, getPascalCase(baseName) || "New", takenNames);
  while (existsSync(path.join(directory, name + extension))) {
    const number = Number(/\d+$/.exec(name)?.[0] ?? 1) + 1;
    name = `${name.replace(/\d+$/, "")}${number}`;
  }
  return { file: path.join(directory, name + extension), name };
}

/** Returns how a module would import a file, in the same form as its other imports. */
function getImportPath(module: SourceModule, file: string): string {
  const relativePath = path.relative(path.dirname(module.file), file).split(path.sep).join("/");
  const hasExtensions = [...module.imports.keys()].some((source) => /^\..*\.[jt]sx?$/.test(source));
  const importPath = hasExtensions ? relativePath : relativePath.replace(/\.[jt]sx?$/, "");
  return importPath.startsWith(".") ? importPath : `./${importPath}`;
}
