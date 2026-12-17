import { existsSync, realpathSync, statSync } from "fs";
import { createRequire } from "module";
import path from "path";
import type ts from "typescript";

import { getLiteralValue, Project, TypeScript } from "./componentTypes";
import { EditorError } from "./EditorError";
import { getModifiedTime, isCodeFile, readPackageJson } from "./fileSystem";
import { PRESENTER, PRESENTER_ENTRY_COMPONENTS } from "./presenterApi";

/**
 * The presentation's code as TypeScript sees it, with the types of everything in it. What's in
 * the project is only worked out again when files are added or removed, or its settings change.
 */
export class TypeScriptProject {
  private readonly mainPath: string;
  private service: { ts: TypeScript; languageService: ts.LanguageService } | null = null;
  private project: Project | null = null;
  /** The settings and files from tsconfig.json, until something changes them */
  private config: ts.ParsedCommandLine | null = null;
  /** Code that imports Presenter.js and its libraries, and what it was made from */
  private mainCode: { code: string; version: string } | null = null;

  constructor(private readonly root: string) {
    this.mainPath = path.join(root, "__presenter-editor__.ts");
  }

  get ts(): TypeScript {
    this.service ??= this.startService();
    return this.service.ts;
  }

  /** Whether a file is the one that the project adds itself, rather than one of the presentation's. */
  isMainFile(file: string): boolean {
    return file === this.mainPath;
  }

  /** Takes note of a file that's been added, removed, or changed, in case it changes the project. */
  noticeFile(file: string, change: "add" | "unlink" | "change"): void {
    const name = path.basename(file);
    if (name === "tsconfig.json" || name.startsWith("tsconfig.")) {
      this.config = null;
    } else if (change !== "change" && isCodeFile(file)) {
      // Whether the file is part of the project depends on tsconfig.json, which lists its files
      const isKnown = this.config?.fileNames.some(
        (other) => path.resolve(other) === path.resolve(file),
      );
      if (this.config !== null && isKnown !== (change === "add")) {
        this.config = null;
      }
    }
  }

  /** Returns the project as its files are now, reusing as much as possible from last time. */
  getProject(): Project {
    this.service ??= this.startService();
    const { languageService, ts } = this.service;
    const program = languageService.getProgram();
    const mainFile = program?.getSourceFile(this.mainPath);
    if (program === undefined || mainFile === undefined) {
      throw new EditorError("The presentation's types couldn't be loaded.");
    }
    if (this.project?.program === program) {
      return this.project;
    }

    const checker = program.getTypeChecker();
    const packages = mainFile.statements.flatMap((statement) =>
      ts.isImportDeclaration(statement)
        ? [(statement.moduleSpecifier as ts.StringLiteral).text]
        : [],
    );
    const [objectType, slideType, animationType] = mainFile.statements.flatMap((statement) =>
      ts.isVariableStatement(statement)
        ? [checker.getTypeAtLocation(statement.declarationList.declarations[0]!.name)]
        : [],
    );
    const presenter = checker.getSymbolAtLocation(
      (mainFile.statements[0] as ts.ImportDeclaration).moduleSpecifier,
    );
    if (presenter === undefined) {
      throw new EditorError("Presenter.js isn't installed in this presentation.");
    }

    const constants = checker.getExportsOfModule(presenter).flatMap((symbol) => {
      const members = checker
        .getTypeOfSymbolAtLocation(symbol, mainFile)
        .getProperties()
        .map((member) => [
          getLiteralValue(checker.getTypeOfSymbolAtLocation(member, mainFile)),
          member.name,
        ]);
      const isConstant =
        members.length > 1 &&
        members.every(([value, name]) => value !== null && /^[A-Z_\d]+$/.test(String(name)));
      return isConstant
        ? [{ name: symbol.name, members: new Map(members as [string | number, string][]) }]
        : [];
    });

    this.project = {
      program,
      checker,
      mainFile,
      objectType: objectType!,
      slideType: slideType!,
      animationType: animationType!,
      constants,
      packages,
    };
    return this.project;
  }

  private startService(): { ts: TypeScript; languageService: ts.LanguageService } {
    const { mainPath, root } = this;
    const ts = loadTypeScript(root);

    const languageService = ts.createLanguageService({
      getCompilationSettings: () => ({
        ...this.getConfig(ts).options,
        noEmit: true,
        skipLibCheck: true,
      }),
      getCurrentDirectory: () => root,
      getDefaultLibFileName: (settings) => ts.getDefaultLibFilePath(settings),
      getScriptFileNames: () => [...this.getConfig(ts).fileNames, mainPath],
      getScriptVersion: (file) =>
        file === mainPath
          ? this.getMainCode().version
          : String(statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0),
      getScriptSnapshot: (file) => {
        const code = file === mainPath ? this.getMainCode().code : ts.sys.readFile(file);
        return code === undefined ? undefined : ts.ScriptSnapshot.fromString(code);
      },
      fileExists: (file) => file === mainPath || ts.sys.fileExists(file),
      readFile: ts.sys.readFile,
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
      realpath: (file) => ts.sys.realpath?.(file) ?? file,
    });
    return { ts, languageService };
  }

  private getConfig(ts: TypeScript): ts.ParsedCommandLine {
    const { root } = this;
    const configPath = path.join(root, "tsconfig.json");
    this.config ??= existsSync(configPath)
      ? ts.parseJsonConfigFileContent(
          ts.readConfigFile(configPath, ts.sys.readFile).config,
          ts.sys,
          root,
        )
      : ts.parseJsonConfigFileContent(
          { include: ["src"], compilerOptions: { allowJs: true, moduleResolution: "bundler" } },
          ts.sys,
          root,
        );
    return this.config;
  }

  /** Returns code that imports what components can come from, which changes with package.json. */
  private getMainCode(): { code: string; version: string } {
    const version = [
      getModifiedTime(path.join(this.root, "package.json")),
      getModifiedTime(path.join(this.root, "node_modules")),
    ].join(":");
    if (this.mainCode?.version !== version) {
      const code = [
        // Parts of Presenter.js that are imported on their own come last, after its libraries
        ...[
          PRESENTER.package,
          ...getLibraries(this.root),
          ...Object.keys(PRESENTER_ENTRY_COMPONENTS),
        ].map((name, index) => `import * as library${index} from ${JSON.stringify(name)};`),
        "declare const object: library0.SlideObject;",
        "declare const slide: library0.Slide;",
        "declare const animation: library0.UnitSlideAnimation;",
      ].join("\n");
      this.mainCode = { code, version: `${version}:${code}` };
    }
    return this.mainCode;
  }
}

/** Returns the packages that a presentation uses which are themselves made for Presenter.js. */
function getLibraries(root: string): string[] {
  const dependencies = readPackageJson(root)?.dependencies;
  return Object.keys(dependencies ?? {}).filter((name) => {
    const directory = path.join(root, "node_modules", name);
    if (name === PRESENTER.package || !existsSync(directory)) {
      return false;
    }
    const library = readPackageJson(realpathSync(directory));
    return PRESENTER.package in { ...library?.dependencies, ...library?.peerDependencies };
  });
}

function loadTypeScript(root: string): TypeScript {
  const require = createRequire(path.join(root, "package.json"));
  try {
    return require("typescript");
  } catch (cause) {
    throw new EditorError("Adding components requires TypeScript to be installed.", { cause });
  }
}
