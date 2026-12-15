import { existsSync, readFileSync } from "fs";
import path from "path";

import { Located } from "./ast";
import { findBinding, findExportName, getName } from "./bindings";
import { ComponentCatalog } from "./ComponentCatalog";
import { getImportPath } from "./ImportEditor";
import { insertAfterItem } from "./listEdits";
import { getPascalCase, getUnusedName } from "./names";
import { PRESENTER } from "./presenterApi";
import { Draft, getMostCommon } from "./SlideCode";
import { SourceFiles } from "./SourceFiles";
import { SourceModule, SourceModules } from "./SourceModules";

/** Finds and creates the files that slides and images are kept in. */
export class SlideFiles {
  constructor(
    private readonly modules: SourceModules,
    private readonly files: SourceFiles,
    private readonly catalog: ComponentCatalog,
  ) {}

  /** Adds a slide from a file of its own after another slide. */
  addSlideFile(
    { imports, module, output }: Draft,
    element: Located,
    file: string,
    exportName: string,
  ): void {
    const name = imports.add(getImportPath(module, file), exportName);
    insertAfterItem(output, module.code, element, [name]);
  }

  /** Returns the file that a slide is in, if it has one of its own, following re-exports. */
  findSlideFile(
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
  getSlideStyle(module: SourceModule) {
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
  getSlideSource(module: SourceModule): string {
    const sources = this.modules
      .getAll()
      .filter(({ file }) => this.files.getLibraryName(file) === null && file !== module.file)
      .flatMap(({ ast }) => ast.program.body)
      .flatMap((statement) =>
        statement.type === "ImportDeclaration" &&
        !statement.source.value.startsWith(".") &&
        statement.specifiers.some(
          (specifier) =>
            specifier.type === "ImportSpecifier" && getName(specifier.imported) === PRESENTER.slide,
        )
          ? [statement.source.value]
          : [],
      );
    return (
      getMostCommon(sources) ?? this.catalog.findPackageWith(PRESENTER.slide) ?? PRESENTER.package
    );
  }

  /** Returns where to save an image, which is where it already is if the presentation has it. */
  getImageFile(name: string, contents: Buffer): { file: string; isNew: boolean } {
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

  /** Returns a path for messages, relative to the presentation. */
  getDisplayPath(file: string): string {
    return path.relative(this.files.root, file);
  }
}

/** Returns a file that doesn't exist yet, and whose name nothing in a module uses. */
export function getNewFile(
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
