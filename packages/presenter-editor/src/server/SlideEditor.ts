import { existsSync, readFileSync } from "fs";
import path from "path";

import type { ArrayExpression, CallExpression, ObjectProperty } from "@babel/types";
import MagicString from "magic-string";

import {
  Api,
  Clip,
  ColorValue,
  ComponentCall,
  ComponentOption,
  HistoryState,
  ListValue,
  ListItem,
  OptionPath,
  OptionType,
  SiteId,
  StaticValue,
} from "../shared/protocol";
import { Located, Node, walk, withoutTypes } from "./ast";
import { findBinding, getAncestors, getName } from "./bindings";
import {
  getStartWithComments,
  getPascalCase,
  getUnusedName,
  ImportEditor,
  insertAfterItem,
  insertIntoList,
  addProperties,
  removeFromList,
  removeWithLine,
} from "./codeEdits";
import { copyItem, pasteItem } from "./clipboard";
import { ComponentCatalog, ComponentSource, Option } from "./ComponentCatalog";
import { EditorError } from "./EditorError";
import { findDeclaration, getRootIdentifier } from "./declarations";
import { findReferences, removeAnimations, removeImports, removeUnused } from "./removeUnused";
import { getListCode, getListValue, isListValue } from "./listOptions";
import { findRenamableVariable, renameVariable } from "./renaming";
import {
  addSlideProperty,
  Draft,
  getMostCommon,
  getStatementStart,
  getVariableName,
  SlideCode,
} from "./SlideCode";
import { FileChange } from "./SourceEditor";
import { SourceFiles } from "./SourceFiles";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";
import { getStaticValue } from "./traceProperties";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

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
    return this.insertObject(slide, source.name.split(".").at(-1)!, source.resultKey, (draft) => {
      const callee = this.importComponent(draft, source);
      const args = this.catalog.createArguments(source, { placement, title: null }, (name) =>
        draft.imports.add("presenter", name),
      );
      return `${callee}(${args})`;
    });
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
    return this.insertObject(
      slide,
      "Image",
      null,
      ({ imports }) =>
        `${imports.add("presenter", "Image")}({
          imagePath: ${JSON.stringify(imagePath)},
          anchor: ${imports.add("presenter", "Anchor")}.CENTER,
          x: ${x}, y: ${y}, width: ${width}, height: ${height},
        })`,
      isNew && contents !== null ? [{ file, before: null, after: contents }] : [],
    );
  }

  duplicateObject({ item }: Request<"duplicateObject">): Promise<HistoryState> {
    const { element, elements, module } = this.slideCode.getItem(item);
    if (element.type === "SpreadElement") {
      throw new EditorError(
        "This is created along with other objects, so it can only be duplicated in the code.",
      );
    }
    const draft = this.slideCode.createDraft(module);
    const itemText = this.duplicateValue(draft, element);
    const isLast = element === elements.at(-1);
    insertAfterItem(draft.output, module.code, isLast ? elements.at(-1)! : element, [itemText]);
    return this.slideCode.apply(draft);
  }

  copyObject({ item }: Request<"copyObject">): Promise<Clip> {
    const { element, module } = this.slideCode.getItem(item);
    return Promise.resolve(copyItem(module, element));
  }

  pasteObject({ clip, slide }: Request<"pasteObject">): Promise<HistoryState> {
    const { module } = this.slideCode.getCall(slide);
    // Checks that it can be pasted before anything is changed
    pasteItem(module, clip, (_, name) => name);
    return this.insertObject(slide, clip.label, null, (draft) =>
      pasteItem(module, clip, (source, name) => draft.imports.add(source, name)),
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
    const baseName = `${getPascalCase(title) || "New"}Slide`.replace(/SlideSlide$/, "Slide");
    const { file, name } = getNewFile(module, directory, baseName, extension);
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
    const { file, name } = getNewFile(module, dir, originalName, ext);
    const output = new MagicString(slideModule.code);
    const newExportName = exportName === "default" ? "default" : name;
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

  async removeItem({ item }: Request<"removeItem">): Promise<HistoryState> {
    const { element, elements, module } = this.slideCode.getItem(item);
    const draft = this.slideCode.createDraft(module);
    const slideFile = this.findSlideFile(module, element);
    removeFromList(draft.output, module.code, elements, [element]);
    removeUnused(draft.output, module, element, { isObject: true });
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

  /** Puts objects that are next to each other in a group, where the frontmost one was. */
  groupItems({ items }: Request<"groupItems">): Promise<HistoryState> {
    const [first] = items;
    if (first === undefined || items.some(({ list }) => list !== first.list)) {
      throw new EditorError("Only objects in the same group can be grouped together.");
    }
    const { elements, module } = this.slideCode.getItem(first);
    const grouped = [...new Set(items.map(({ index }) => index))]
      .sort((a, b) => a - b)
      .map((index) => elements[index]);
    if (grouped.some((element) => element === undefined)) {
      throw new EditorError("The code has changed since this was selected. Try again.");
    }
    if (grouped.some((element) => element!.type === "SpreadElement")) {
      throw new EditorError("Objects that are made in a loop can't be grouped yet.");
    }
    const draft = this.slideCode.createDraft(module);
    const group = draft.imports.add("presenter", "Group");
    const texts = grouped.map((element) => module.code.slice(element!.start, element!.end));
    const last = grouped.at(-1)!;
    draft.output.update(last.start, last.end, `${group}([${texts.join(", ")}])`);
    removeFromList(draft.output, module.code, elements, grouped.slice(0, -1) as Located[]);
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

  /**
   * Puts what's in a group in its place, as long as the group doesn't change how they look. The
   * group's own animations go with it.
   */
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

  /** Puts a group's objects in its place, without the options that the group set. */
  ungroupItem({ item }: Request<"ungroupItem">): Promise<HistoryState> {
    const { call, declaration, element, module, objects, props, variable } = this.findGroup(item);
    const draft = this.slideCode.createDraft(module);
    const removed: Located[] = [];
    if (variable !== null) {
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
    const texts = children.map((child) => module.code.slice(child.start, child.end));
    if (texts.length === 0) {
      removeFromList(draft.output, module.code, this.slideCode.getItem(item).elements, [element]);
    } else {
      draft.output.update(element.start, element.end, texts.join(", "));
    }
    if (declaration !== null) {
      removeWithLine(
        draft.output,
        module.code,
        declaration.statement.start,
        declaration.statement.end,
      );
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
    // Only what's in each place changes, so that commas and blank lines stay where they are
    for (const [position, element] of elements.entries()) {
      const moved = newOrder[position]!;
      if (moved !== element) {
        const text = code.slice(getStartWithComments(code, moved), moved.end);
        draft.output.update(getStartWithComments(code, element), element.end, text);
      }
    }
    return this.slideCode.apply(draft);
  }

  // Code

  private getDisplayPath(file: string): string {
    return path.relative(this.files.root, file);
  }

  /** Adds an object to the end of a slide's objects, so that it's in front of the others. */
  private insertObject(
    slide: SiteId,
    componentName: string,
    resultKey: string | null,
    createCode: (draft: Draft) => string,
    otherFiles: FileChange[] = [],
  ): Promise<HistoryState> {
    const { call, module } = this.slideCode.getCall(slide);
    const draft = this.slideCode.createDraft(module);
    const { code } = module;
    const name = getUnusedName(module, getVariableName(componentName));
    const item = resultKey === null ? name : `${name}.${resultKey}`;

    const { list, statement } = this.slideCode.findList(module, call, "objects");
    const definition = `const ${name} = ${createCode(draft)};`;
    const position = getStatementStart(module, statement);
    const indent = /[^\S\n]*$/.exec(code.slice(0, position))![0];
    draft.output.appendLeft(position, `${definition}\n\n${indent}`);
    if (list !== null) {
      insertIntoList(draft.output, code, list.elements as Located[], [item], list.start + 1);
    } else {
      addSlideProperty(draft, call, `objects: [${item}]`);
    }
    return this.slideCode.apply(draft, otherFiles);
  }

  /** Returns code for another copy of a list's item, after adding anything that it needs. */
  private duplicateValue({ module, output }: Draft, element: Located): string {
    const { code } = module;
    const text = code.slice(element.start, element.end);
    const root = getRootIdentifier(element);
    const declaration = root && findDeclaration(module, root);
    if (!root || !declaration) {
      return text;
    }
    const { declarator, statement } = declaration;
    const name = getUnusedName(module, root.name);
    const init = declarator.init as Located;
    const indent = /[^\S\n]*$/.exec(code.slice(0, statement.start))![0];
    output.appendLeft(
      statement.end,
      `\n\n${indent}const ${name} = ${code.slice(init.start, init.end)};`,
    );
    return name + code.slice(root.end, element.end);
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

  /** Returns the file that a slide is in, if it has one of its own. */
  private findSlideFile(
    module: SourceModule,
    element: Located,
  ): { module: SourceModule; exportName: string } | null {
    if (element.type !== "Identifier") {
      return null;
    }
    for (const statement of module.ast.program.body) {
      if (statement.type === "ImportDeclaration") {
        const specifier = statement.specifiers.find(({ local }) => local.name === element.name);
        const source = specifier && this.modules.getImport(module, statement.source.value);
        if (source && this.files.getLibraryName(source.file) === null) {
          const exportName =
            specifier.type === "ImportSpecifier" ? getName(specifier.imported) : "default";
          return exportName === null ? null : { module: source, exportName };
        }
      }
    }
    return null;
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

// Names

/** Returns a file that doesn't exist yet, and whose name nothing in a module uses. */
function getNewFile(
  module: SourceModule,
  directory: string,
  baseName: string,
  extension: string,
): { file: string; name: string } {
  let name = getUnusedName(module, baseName);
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
