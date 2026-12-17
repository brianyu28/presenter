import { existsSync } from "fs";
import path from "path";

import MagicString from "magic-string";

import { Api, Clip, HistoryState, ListItem, SiteId } from "../shared/protocol";
import { Located, walk } from "./ast";
import { getExports } from "./bindings";
import { copyItem, pasteItem } from "./clipboard";
import { ComponentCatalog } from "./ComponentCatalog";
import { Duplicator } from "./Duplicator";
import { EditorError } from "./EditorError";
import { contains } from "./fileSystem";
import { getImportPath, importComponent } from "./ImportEditor";
import { insertAfterItem, insertIntoList } from "./listEdits";
import { findItems } from "./ListEditor";
import { getPascalCase, getUnusedName, getVariableName } from "./names";
import { PRESENTER } from "./presenterApi";
import { findScope, getParent, getVariablesNamed } from "./scopes";
import { Draft, getStatementStart, SlideCode } from "./SlideCode";
import { getNewFile, SlideFiles } from "./SlideFiles";
import { FileChange } from "./SourceEditor";
import { SourceFiles } from "./SourceFiles";
import { SourceModule } from "./SourceModules";

type Request<K extends keyof Api> = Parameters<Api[K]>[0];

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

/** Adds slides and objects, and makes copies of them, by changing the code that creates them. */
export class SlideEditor {
  constructor(
    private readonly files: SourceFiles,
    private readonly slideCode: SlideCode,
    private readonly catalog: ComponentCatalog,
    private readonly slideFiles: SlideFiles,
    private readonly duplicator: Duplicator,
  ) {}

  // Objects

  addObject({ component, placement, slide }: Request<"addObject">): Promise<HistoryState> {
    const source = this.catalog.getComponent(component);
    const createCode = (draft: Draft) => {
      const callee = importComponent(draft.imports, draft.module, source);
      const args = this.catalog.createArguments(source, { placement, title: null }, (name) =>
        draft.imports.add(PRESENTER.package, name),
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
      if (!contains(publicDirectory, file) || !existsSync(file)) {
        throw new EditorError(`There isn't an image called ${name}.`);
      }
    } else {
      contents = Buffer.from(data, "base64");
      ({ file, isNew } = this.slideFiles.getImageFile(path.basename(name), contents));
    }
    const imagePath = path
      .relative(path.join(this.files.root, "public"), file)
      .split(path.sep)
      .join("/");
    const { height, width, x, y } = placement;
    const createCode = ({ imports }: Draft) =>
      `${imports.add(PRESENTER.package, PRESENTER.image)}({
        imagePath: ${JSON.stringify(imagePath)},
        anchor: ${imports.add(PRESENTER.package, PRESENTER.anchor)}.CENTER,
        x: ${x}, y: ${y}, width: ${width}, height: ${height},
      })`;
    return this.insertObjects(
      slide,
      [{ componentName: PRESENTER.image, resultKey: null, createCode }],
      isNew && contents !== null ? [{ file, before: null, after: contents }] : [],
    );
  }

  duplicateObjects({ objects }: Request<"duplicateObjects">): Promise<HistoryState> {
    const { lists, module } = findItems(
      this.slideCode,
      objects.map(({ item }) => item),
    );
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
        this.duplicator.duplicateValue(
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
    const { lists, module } = findItems(this.slideCode, items);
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

  addSlide({ after, component, title }: Request<"addSlide">): Promise<HistoryState> {
    const { element, module } = this.slideCode.getItem(after);
    const draft = this.slideCode.createDraft(module);
    const source = component === null ? null : this.catalog.getComponent(component);
    const { directory, extension, isDefault } = this.slideFiles.getSlideStyle(module);
    // A slide called “Slide” needs a name that's different from the function
    const pascalTitle = getPascalCase(title);
    const baseName =
      pascalTitle === "Slide"
        ? "NewSlide"
        : `${pascalTitle || "New"}Slide`.replace(/SlideSlide$/, "Slide");
    const calleeName = source?.exportPath[0] === "default" ? null : source?.exportPath[0];
    const { file, name } = getNewFile(module, directory, baseName, extension, [
      PRESENTER.slide,
      ...(calleeName ? [calleeName] : []),
    ]);

    let definition: string;
    let importCode: string;
    if (source === null) {
      definition = `Slide({
      title: ${JSON.stringify(title || "New Slide")},
      objects: [],
    })`;
      importCode = `import { Slide } from ${JSON.stringify(this.slideFiles.getSlideSource(module))};\n`;
    } else {
      // A slide from a template gets a file of its own too, so that it has room to grow
      const names = new Map<string, Set<string>>([[PRESENTER.package, new Set()]]);
      const args = this.catalog.createArguments(
        source,
        { placement: null, title: title || "Title" },
        (importedName) => (names.get(PRESENTER.package)!.add(importedName), importedName),
      );
      const [exportName = "", ...members] = source.exportPath;
      const isDefaultExport = exportName === "default";
      const local = isDefaultExport ? getPascalCase(path.parse(source.source).name) : exportName;
      const specifier = source.isPackage
        ? source.source
        : getImportPath(module, source.source, file);
      if (!isDefaultExport) {
        names.set(specifier, (names.get(specifier) ?? new Set()).add(local));
      }
      importCode = [
        ...(isDefaultExport ? [`import ${local} from ${JSON.stringify(specifier)};`] : []),
        ...[...names].flatMap(([from, list]) =>
          list.size === 0
            ? []
            : [`import { ${[...list].sort().join(", ")} } from ${JSON.stringify(from)};`],
        ),
        "",
      ].join("\n");
      definition = `${[local, ...members].join(".")}(${args})`;
    }
    const code = [
      `${importCode}\n`,
      isDefault
        ? `const slide = ${definition};\n\nexport default slide;\n`
        : `export const ${name} = ${definition};\n`,
    ].join("");
    this.slideFiles.addSlideFile(draft, element, file, isDefault ? "default" : name);
    return this.slideCode.apply(draft, [{ file, before: null, after: code }]);
  }

  duplicateSlide({ item }: Request<"duplicateSlide">): Promise<HistoryState> {
    const { element, module } = this.slideCode.getItem(item);
    const draft = this.slideCode.createDraft(module);
    const source = this.slideFiles.findSlideFile(module, element);
    if (source === null) {
      insertAfterItem(draft.output, module.code, element, [
        this.duplicator.duplicateValue(draft, element),
      ]);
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
      renameExport(output, slideModule, exportName, newExportName);
    }
    this.slideFiles.addSlideFile(draft, element, file, newExportName);
    return this.slideCode.apply(draft, [{ file, before: null, after: output.toString() }]);
  }

  // Code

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
      this.slideCode.addSlideProperty(draft, call, `objects: [${items.join(", ")}]`);
    }
    return this.slideCode.apply(draft, otherFiles);
  }
}

/** Renames what a module exports, along with the variable that it exports, if it has the same name. */
function renameExport(
  output: MagicString,
  module: SourceModule,
  exportName: string,
  newName: string,
): void {
  const exported = getExports(module).find(
    ({ name, source }) => name === exportName && source === null,
  );
  if (exported === undefined || exported.localName === null) {
    return;
  }
  const { program } = module.ast;
  if (exported.localName !== exportName) {
    // Like `export { slide as Intro }`, where only the exported name changes
    walk(program, (node, parent) => {
      if (
        parent?.type === "ExportSpecifier" &&
        parent.exported === node &&
        parent.local !== node &&
        (node as { name?: string }).name === exportName
      ) {
        output.update((node as Located).start, (node as Located).end, newName);
      }
    });
    return;
  }
  for (const variable of getVariablesNamed(module, exportName)) {
    if (findScope(module, variable, exportName) !== program) {
      continue;
    }
    // A property like `{ Intro }` keeps its key
    const parent = getParent(module, variable);
    const isShorthand = parent?.type === "ObjectProperty" && parent.shorthand;
    output.update(
      variable.start,
      variable.end,
      isShorthand ? `${exportName}: ${newName}` : newName,
    );
  }
}

function getItemKey({ index, list }: ListItem): string {
  return `${list}:${index}`;
}
