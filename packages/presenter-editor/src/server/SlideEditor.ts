import { existsSync, readFileSync } from "fs";
import path from "path";

import type { ArrayExpression, CallExpression, ObjectProperty } from "@babel/types";
import MagicString from "magic-string";

import {
  Api,
  ColorValue,
  ComponentCall,
  ComponentOption,
  HistoryState,
  ListItem,
  OptionPath,
  OptionType,
  SiteId,
  StaticValue,
} from "../shared/protocol";
import { Located, Node, walk, withoutTypes } from "./ast";
import { findBinding, getAncestors, getName } from "./bindings";
import {
  getPascalCase,
  getUnusedName,
  ImportEditor,
  insertAfterItem,
  insertIntoList,
  addProperties,
  removeFromList,
} from "./codeEdits";
import { ComponentCatalog, ComponentSource, Option } from "./ComponentCatalog";
import { EditorError } from "./EditorError";
import { findDeclaration, getRootIdentifier } from "./declarations";
import { removeUnused } from "./removeUnused";
import { FileChange, SourceEditor } from "./SourceEditor";
import { SourceFiles } from "./SourceFiles";
import { getCalleeName, SourceModule, SourceModules } from "./SourceModules";
import { getStaticValue } from "./traceProperties";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

/** A change to one of a presentation's files, put together from any number of smaller ones. */
interface Draft {
  readonly module: SourceModule;
  readonly output: MagicString;
  readonly imports: ImportEditor;
}

const IMAGE_FILE = /\.(avif|gif|jpe?g|png|svg|webp)$/i;

/** Adds, removes, and configures slides and objects by changing the code that creates them. */
export class SlideEditor {
  constructor(
    private readonly modules: SourceModules,
    private readonly files: SourceFiles,
    private readonly editor: SourceEditor,
    private readonly catalog: ComponentCatalog,
  ) {}

  // Components

  getComponentCalls({ sites }: Request<"getComponentCalls">): ComponentCall[] {
    return sites.flatMap((site) => {
      const { call, module } = this.getCall(site);
      const options = this.catalog.getCallOptions(module.file, call.start, call.end);
      const name = getCalleeName(call.callee);
      return options === null || name === null
        ? []
        : [{ site, name, options: options.map((option) => describeOption(module, call, option)) }];
    });
  }

  setOption({ path: optionPath, site, value }: Request<"setOption">): Promise<HistoryState> {
    const { call, module } = this.getCall(site);
    const option = this.catalog
      .getCallOptions(module.file, call.start, call.end)
      ?.find((other) => other.path.join() === optionPath.join());
    if (option === undefined) {
      throw new EditorError("This can't be changed here.");
    }

    const draft = this.createDraft(module);
    const [index, key] = option.path;
    const args = call.arguments as Located[];
    const argument = args[index];
    const existing = findOptionValue(call, option.path);
    const text = getOptionCode(draft, option.type, value, existing);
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
    return this.apply(draft);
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
    const contents = Buffer.from(data, "base64");
    const { file, isNew } = this.getImageFile(path.basename(name), contents);
    const { height, width, x, y } = placement;
    return this.insertObject(
      slide,
      "Image",
      null,
      ({ imports }) =>
        `${imports.add("presenter", "Image")}({
          imagePath: ${JSON.stringify(path.basename(file))},
          anchor: ${imports.add("presenter", "Anchor")}.CENTER,
          x: ${x}, y: ${y}, width: ${width}, height: ${height},
        })`,
      isNew ? [{ file, before: null, after: contents }] : [],
    );
  }

  duplicateObject({ item }: Request<"duplicateObject">): Promise<HistoryState> {
    const { element, elements, module } = this.getItem(item);
    if (element.type === "SpreadElement") {
      throw new EditorError(
        "This is created along with other objects, so it can only be duplicated in the code.",
      );
    }
    const draft = this.createDraft(module);
    const itemText = this.duplicateValue(draft, element);
    const isLast = element === elements.at(-1);
    insertAfterItem(draft.output, module.code, isLast ? elements.at(-1)! : element, [itemText]);
    return this.apply(draft);
  }

  // Slides

  addSlide({ after, component, title }: Request<"addSlide">): Promise<HistoryState> {
    const { element, module } = this.getItem(after);
    const draft = this.createDraft(module);
    if (component !== null) {
      const source = this.catalog.getComponent(component);
      const callee = this.importComponent(draft, source);
      const args = this.catalog.createArguments(
        source,
        { placement: null, title: title || "Title" },
        (name) => draft.imports.add("presenter", name),
      );
      insertAfterItem(draft.output, module.code, element, [`${callee}(${args})`]);
      return this.apply(draft);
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
    return this.apply(draft, [{ file, before: null, after: code }]);
  }

  duplicateSlide({ item }: Request<"duplicateSlide">): Promise<HistoryState> {
    const { element, module } = this.getItem(item);
    const draft = this.createDraft(module);
    const source = this.findSlideFile(module, element);
    if (source === null) {
      insertAfterItem(draft.output, module.code, element, [this.duplicateValue(draft, element)]);
      return this.apply(draft);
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
    return this.apply(draft, [{ file, before: null, after: output.toString() }]);
  }

  // Lists

  async removeItem({ item }: Request<"removeItem">): Promise<HistoryState> {
    const { element, elements, module } = this.getItem(item);
    const draft = this.createDraft(module);
    const slideFile = this.findSlideFile(module, element);
    removeFromList(draft.output, module.code, elements, [element]);
    removeUnused(draft.output, module, element);
    const history = await this.apply(draft);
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

  moveItem({ index, item }: Request<"moveItem">): Promise<HistoryState> {
    const { elements, module } = this.getItem(item);
    const draft = this.createDraft(module);
    const newOrder = elements.toSpliced(item.index, 1).toSpliced(index, 0, elements[item.index]!);
    // Only what's in each place changes, so that commas and comments stay where they are
    for (const [position, { end, start }] of elements.entries()) {
      const moved = newOrder[position]!;
      if (moved !== elements[position]) {
        draft.output.update(start, end, module.code.slice(moved.start, moved.end));
      }
    }
    return this.apply(draft);
  }

  // Code

  private getCall(site: SiteId): { module: SourceModule; call: Located<CallExpression> } {
    const found = this.modules.getCall(site);
    if (found === null) {
      throw new EditorError("The code has changed since this was selected. Try again.");
    }
    return found;
  }

  private getItem({ index, list: site }: ListItem): {
    module: SourceModule;
    elements: Located[];
    element: Located;
  } {
    const found = this.modules.getList(site);
    const elements = found?.list.elements as Located[] | undefined;
    const element = elements?.[index];
    if (!found || !elements || !element) {
      throw new EditorError("The code has changed since this was selected. Try again.");
    }
    return { module: found.module, elements, element };
  }

  private createDraft(module: SourceModule): Draft {
    if (!this.files.isEditable(module.file)) {
      throw new EditorError("This code is in a library that can't be edited here.");
    }
    return { module, output: new MagicString(module.code), imports: new ImportEditor(module) };
  }

  private apply({ imports, module, output }: Draft, otherFiles: FileChange[] = []) {
    imports.apply(output);
    const { code: before, file } = module;
    return this.editor.applyEdits([
      { module, file, before, after: output.toString() },
      ...otherFiles,
    ]);
  }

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
    const { call, module } = this.getCall(slide);
    const draft = this.createDraft(module);
    const { code } = module;
    const name = getUnusedName(module, getVariableName(componentName));
    const item = resultKey === null ? name : `${name}.${resultKey}`;

    const { list, statement } = findObjects(this.modules, module, call);
    const definition = `const ${name} = ${createCode(draft)};`;
    const position = getStatementStart(module, statement);
    const indent = /[^\S\n]*$/.exec(code.slice(0, position))![0];
    draft.output.appendLeft(position, `${definition}\n\n${indent}`);
    if (list !== null) {
      insertIntoList(draft.output, code, list.elements as Located[], [item], list.start + 1);
    } else {
      const objects = `objects: [${item}]`;
      const props = call.arguments[0] as Located | undefined;
      if (props === undefined) {
        draft.output.appendLeft(call.end - 1, `{ ${objects} }`);
      } else {
        const { properties } = withoutTypes(props) as { properties?: Located[] };
        insertIntoList(draft.output, code, properties ?? [], [objects], props.start + 1);
      }
    }
    return this.apply(draft, otherFiles);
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

/** Finds the list of a slide's objects, or where to put one, given the call that creates it. */
function findObjects(
  modules: SourceModules,
  module: SourceModule,
  call: Located<CallExpression>,
): { list: Located<ArrayExpression> | null; statement: Located } {
  const name = getCalleeName(call.callee);
  for (const argument of call.arguments as Located[]) {
    const props = withoutTypes(argument);
    if (props.type !== "ObjectExpression") {
      continue;
    }
    for (const property of props.properties) {
      if (property.type === "ObjectProperty" && getName(property.key) === "objects") {
        let value = withoutTypes(property.value);
        if (value.type === "Identifier") {
          const binding = findBinding(modules, module, value, value.name);
          if (binding.type === "constant" && binding.module === module) {
            value = withoutTypes(binding.node);
          }
        }
        if (value.type === "ArrayExpression") {
          return { list: value, statement: getStatement(module, value) };
        }
        throw new EditorError(
          "This slide's objects are calculated, so more can only be added in the code.",
        );
      }
    }
  }
  if (name !== "Slide") {
    throw new EditorError(
      `Everything on this slide comes from ${name}. Add objects to a blank slide instead.`,
    );
  }
  return { list: null, statement: getStatement(module, call) };
}

/** Returns the innermost statement that a node is in. */
function getStatement(module: SourceModule, node: Located): Located {
  const ancestors = getAncestors(module, node) as Located[];
  const index = ancestors.findLastIndex(
    (_, position) =>
      position > 0 && ["Program", "BlockStatement"].includes(ancestors[position - 1]!.type),
  );
  return ancestors[index]!;
}

/** Returns where a statement starts, including any comments about it. */
function getStatementStart({ code }: SourceModule, statement: Located): number {
  const comments = (statement.leadingComments ?? []) as unknown as Located[];
  const isOwnLine = ({ start }: Located) => /(^|\n)[^\S\n]*$/.test(code.slice(0, start));
  const attached = comments.filter(
    (comment) => isOwnLine(comment) && !code.slice(comment.end, statement.start).includes("\n\n"),
  );
  return attached[0]?.start ?? statement.start;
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
  value: StaticValue | ColorValue,
  existing: OptionValueNode | null,
): string {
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

function getVariableName(componentName: string): string {
  // Keeps acronyms together, so that `SVGIcon` is `svgIcon`
  return componentName.replace(/^[A-Z]+(?![a-z])|^[A-Z]/, (start) => start.toLowerCase());
}

function getMostCommon<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const [first] = [...counts].sort(([, a], [, b]) => b - a);
  return first?.[0] ?? null;
}
