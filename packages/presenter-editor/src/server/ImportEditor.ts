import path from "path";

import type { ImportDeclaration, ImportSpecifier } from "@babel/types";
import type MagicString from "magic-string";

import { Located, renameInExpression } from "./ast";
import { getName } from "./bindings";
import type { ComponentSource } from "./ComponentCatalog";
import { insertIntoList } from "./listEdits";
import { getPascalCase, getUnusedName } from "./names";
import { PRESENTER } from "./presenterApi";
import { SourceModule } from "./SourceModules";

/** Adds imports to a file, all at once so that each package is only imported from once. */
export class ImportEditor {
  private readonly declarations: Located<ImportDeclaration>[];
  private readonly newNames = new Map<string, { name: string; localName: string }[]>();

  constructor(private readonly module: SourceModule) {
    this.declarations = module.ast.program.body.filter(
      (statement): statement is Located<ImportDeclaration> =>
        statement.type === "ImportDeclaration" && statement.importKind !== "type",
    );
  }

  /** The names of what's newly imported, which new code can't use for anything else */
  get addedNames(): string[] {
    return [...this.newNames.values()].flat().map(({ localName }) => localName);
  }

  /** Returns what to call something from another file or package, importing it if it isn't yet. */
  add(source: string, name: string): string {
    for (const declaration of this.declarations) {
      for (const specifier of declaration.specifiers) {
        const importedName =
          specifier.type === "ImportSpecifier"
            ? specifier.importKind !== "type" && getName(specifier.imported)
            : specifier.type === "ImportDefaultSpecifier" && "default";
        if (declaration.source.value === source && importedName === name) {
          return specifier.local.name;
        }
      }
    }

    const names = this.newNames.get(source) ?? [];
    this.newNames.set(source, names);
    const added = names.find((other) => other.name === name);
    if (added !== undefined) {
      return added.localName;
    }
    const baseName = name === "default" ? getPascalCase(source.split("/").at(-1)!) : name;
    const localName = getUnusedName(this.module, baseName, this.addedNames);
    names.push({ name, localName });
    return localName;
  }

  /**
   * Imports names from Presenter.js that new code uses, and returns the code with whatever they're
   * called in this file, which is something else if the file uses those names already.
   */
  addCode(names: readonly string[], code: string): string {
    const localNames = new Map(names.map((name) => [name, this.add(PRESENTER.package, name)]));
    return renameInExpression(code, localNames);
  }

  apply(output: MagicString): void {
    const { code } = this.module;
    for (const [source, names] of this.newNames) {
      const items = names
        .filter(({ name }) => name !== "default")
        .sort((a, b) => compareNames(a.name, b.name))
        .map(({ localName, name }) => (name === localName ? name : `${name} as ${localName}`));
      const defaultName = names.find(({ name }) => name === "default")?.localName;

      const specifiers = this.declarations
        .find((declaration) => declaration.source.value === source)
        ?.specifiers.filter(
          (specifier): specifier is Located<ImportSpecifier> =>
            specifier.type === "ImportSpecifier",
        );
      if (defaultName === undefined && specifiers !== undefined && specifiers.length > 0) {
        addSpecifiers(output, code, specifiers, items);
        continue;
      }

      const clauses = [defaultName, items.length > 0 && `{ ${items.join(", ")} }`].filter(Boolean);
      const statement = `import ${clauses.join(", ")} from ${JSON.stringify(source)};`;
      const lastImport = this.declarations.at(-1);
      if (lastImport === undefined) {
        output.prependLeft(0, `${statement}\n\n`);
      } else if (source.startsWith(".")) {
        output.appendLeft(lastImport.end, `\n${statement}`);
      } else {
        output.prependLeft(this.declarations[0]!.start, `${statement}\n`);
      }
    }
  }
}

/** Adds names to an import, in alphabetical order if that's how the others are. */
function addSpecifiers(
  output: MagicString,
  code: string,
  specifiers: Located<ImportSpecifier>[],
  items: string[],
): void {
  const names = specifiers.map(({ imported }) => getName(imported) ?? "");
  const isSorted = names.every(
    (name, index) => index === 0 || compareNames(names[index - 1]!, name) <= 0,
  );
  const getNext = (item: string) =>
    isSorted
      ? specifiers.find((_, index) => compareNames(names[index]!, item.split(" ")[0]!) > 0)
      : undefined;
  for (const item of items) {
    const next = getNext(item);
    if (next !== undefined) {
      output.appendLeft(next.start, `${item}, `);
    }
  }
  const lastItems = items.filter((item) => getNext(item) === undefined);
  if (lastItems.length > 0) {
    insertIntoList(output, code, specifiers, lastItems, 0);
  }
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base" });
}

/** Imports a component if it needs to be, and returns code for the function to call. */
export function importComponent(
  imports: ImportEditor,
  module: SourceModule,
  component: ComponentSource,
): string {
  const { exportPath, isPackage, source } = component;
  const [exportName = "", ...members] = exportPath;
  if (source === module.file) {
    return component.name;
  }
  const specifier = isPackage ? source : getImportPath(module, source);
  return [imports.add(specifier, exportName), ...members].join(".");
}

/**
 * Returns how a module would import a file, in the same form as its other imports, or how a new
 * file next to `from` would.
 */
export function getImportPath(module: SourceModule, file: string, from = module.file): string {
  const relativePath = path.relative(path.dirname(from), file).split(path.sep).join("/");
  const hasExtensions = [...module.imports.keys()].some((source) => /^\..*\.[jt]sx?$/.test(source));
  const importPath = hasExtensions ? relativePath : relativePath.replace(/\.[jt]sx?$/, "");
  return importPath.startsWith(".") ? importPath : `./${importPath}`;
}
