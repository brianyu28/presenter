import { existsSync, readFileSync, realpathSync, statSync } from "fs";
import { createRequire } from "module";
import path from "path";
import type ts from "typescript";

import {
  AnimationMethod,
  Component,
  ListItemType,
  OptionPath,
  OptionType,
  Placement,
} from "../shared/protocol";
import { EditorError } from "./EditorError";
import { SourceFiles } from "./SourceFiles";

type TypeScript = typeof ts;

/** A component, along with how to use it in code. */
export interface ComponentSource extends Component {
  /** The package that exports the component, or the path to the file that does */
  readonly source: string;
  readonly isPackage: boolean;
  /** The name of the export, and then of anything inside it, like `["Spark", "Text"]` */
  readonly exportPath: string[];
  /** Where the object is in what the component returns, or null if it's what's returned */
  readonly resultKey: string | null;
  readonly signature: ts.Signature;
}

/** A component's function that returns animations, along with how to call it. */
export interface MethodSource extends AnimationMethod {
  /** Whether it returns a list of animations, rather than only one */
  readonly isList: boolean;
  createArguments(addImport: (name: string) => string): string;
}

/** Something that can be configured about a function, without how a call sets it. */
export interface Option {
  readonly path: OptionPath;
  readonly name: string;
  readonly description: string;
  readonly type: OptionType;
  readonly isRequired: boolean;
  readonly defaultText: string | null;
}

/** A version of a project's code, with everything needed to find out about it. */
interface Project {
  readonly program: ts.Program;
  readonly checker: ts.TypeChecker;
  readonly mainFile: ts.SourceFile;
  readonly objectType: ts.Type;
  readonly slideType: ts.Type;
  readonly animationType: ts.Type;
  /** Constants from Presenter.js for values that are one of several, like `Anchor` */
  readonly constants: { name: string; members: Map<string | number, string> }[];
  readonly packages: string[];
}

/** The parts of Presenter.js that make sense on their own, without any code. */
const PRESENTER_COMPONENTS = ["Text", "Rectangle", "Circle", "Line", "Arrow"];
/** Options that are lists of objects or animations, which are edited in other ways. */
const IGNORED_OPTIONS = new Set(["objectType", "objects", "animations", "extras"]);
const MAX_DEPTH = 4;

/** Finds the components that a presentation could use, based on their types. */
export class ComponentCatalog {
  private readonly mainPath: string;
  private service: { ts: TypeScript; languageService: ts.LanguageService } | null = null;
  private project: Project | null = null;

  constructor(private readonly files: SourceFiles) {
    this.mainPath = path.join(files.root, "__presenter-editor__.ts");
  }

  getComponents(): ComponentSource[] {
    const project = this.getProject();
    const { checker, mainFile, packages, program } = project;

    const packageSymbols = packages.flatMap((name, index) => {
      const statement = mainFile.statements[index] as ts.ImportDeclaration;
      const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
      return symbol ? [{ symbol, source: name, isPackage: true, library: name }] : [];
    });
    const fileSymbols = program.getRootFileNames().flatMap((file) => {
      const sourceFile = file === this.mainPath ? undefined : program.getSourceFile(file);
      const symbol = sourceFile && checker.getSymbolAtLocation(sourceFile);
      return symbol && this.files.getLibraryName(file) === null
        ? [{ symbol, source: file, isPackage: false, library: null }]
        : [];
    });

    return [...fileSymbols, ...packageSymbols].flatMap(({ library, symbol, ...source }) =>
      checker.getExportsOfModule(symbol).flatMap((exported) =>
        this.getComponentsIn(project, exported, [exported.name]).flatMap((component) => {
          const { exportPath } = component;
          if (source.source === "presenter" && !PRESENTER_COMPONENTS.includes(exportPath[0]!)) {
            return [];
          }
          const name =
            exportPath[0] === "default"
              ? path.basename(source.source, path.extname(source.source))
              : exportPath.join(".");
          const id = `${source.source}#${exportPath.join(".")}`;
          return [{ ...component, ...source, id, library, name }];
        }),
      ),
    );
  }

  getComponent(id: string): ComponentSource {
    const component = this.getComponents().find((other) => other.id === id);
    if (component === undefined) {
      throw new EditorError("This component isn't available any more.");
    }
    return component;
  }

  /** Returns a package made for Presenter.js that exports something, other than Presenter.js. */
  findPackageWith(exportName: string): string | null {
    const { checker, mainFile, packages } = this.getProject();
    return (
      packages.slice(1).find((_, index) => {
        const statement = mainFile.statements[index + 1] as ts.ImportDeclaration;
        const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
        return symbol && checker.getExportsOfModule(symbol).some(({ name }) => name === exportName);
      }) ?? null
    );
  }

  /** Returns how to configure what a call creates, or null if it isn't a call to a component. */
  getCallOptions(file: string, start: number, end: number): Option[] | null {
    const project = this.getProject();
    const sourceFile = project.program.getSourceFile(file);
    const call = sourceFile && this.findNode(sourceFile, start, end, this.ts.isCallExpression);
    const signature = call && project.checker.getResolvedSignature(call);
    const declaration = signature?.declaration;
    if (!signature || !declaration) {
      return null;
    }
    const result = signature.getReturnType();
    const isSlide = this.isAssignable(project, result, project.slideType);
    const isFromPresenter = /\/presenter\/(dist|src)\//.test(declaration.getSourceFile().fileName);
    // The presentation's options, like its title, are only set where it's created
    const isPresentation =
      this.ts.isFunctionDeclaration(declaration) && declaration.name?.text === "Presentation";
    if (isFromPresenter && !isSlide && !isPresentation) {
      // These are configured by changing the object's own properties
      return null;
    }
    const options = this.getOptions(project, signature);
    return options.length === 0 ? null : options;
  }

  /** Returns the functions of a variable that return animations, and that can be called as is. */
  getAnimationMethods(file: string, start: number, end: number): MethodSource[] {
    const project = this.getProject();
    const { animationType, checker, program } = project;
    const sourceFile = program.getSourceFile(file);
    const name = sourceFile && this.findNode(sourceFile, start, end, this.ts.isIdentifier);
    if (name === undefined) {
      return [];
    }
    const type = checker.getTypeAtLocation(name);
    if (!isOptionsObject(this.ts, checker, type) || this.isCreated(project, type)) {
      return [];
    }
    return type.getProperties().flatMap((property): MethodSource[] => {
      const signature = this.getTypeOf(project, property).getCallSignatures()[0];
      const result = signature?.getReturnType();
      if (signature === undefined || result === undefined) {
        return [];
      }
      const isList = checker.isArrayLikeType(result);
      const itemType = isList
        ? checker.getIndexTypeOfType(result, this.ts.IndexKind.Number)
        : result;
      if (result.isUnion() || !itemType || !this.isAssignable(project, itemType, animationType)) {
        return [];
      }
      const createArguments = (addImport: (importedName: string) => string) => {
        const defaults = new DefaultCode(this.ts, project, null, addImport);
        return signature.parameters
          .filter((parameter) => !isOptionalParameter(this.ts, parameter))
          .map((parameter) =>
            defaults.create(
              checker.getNonNullableType(this.getTypeOf(project, parameter)),
              parameter.name,
            ),
          );
      };
      return createArguments((importedName) => importedName).includes(null)
        ? []
        : [
            {
              name: property.name,
              description: this.getDescription(project, property),
              isList,
              createArguments: (addImport) => createArguments(addImport).join(", "),
            },
          ];
    });
  }

  /**
   * Returns code for the arguments of a new component. Only sets what's required, and whatever
   * puts the component in the right place.
   */
  createArguments(
    component: ComponentSource,
    { placement, title }: { placement: Placement | null; title: string | null },
    addImport: (name: string) => string,
  ): string {
    const project = this.getProject();
    const { signature } = component;
    const defaults = new DefaultCode(this.ts, project, placement, addImport);
    const parameters = signature.parameters.map((parameter) => ({
      parameter,
      type: project.checker.getNonNullableType(this.getTypeOf(project, parameter)),
      isOptional: isOptionalParameter(this.ts, parameter),
    }));

    const placedIndex =
      placement === null ? -1 : parameters.findIndex(({ type }) => defaults.canPlace(type));
    const codes = parameters.map(({ isOptional, parameter, type }, index): string | undefined => {
      if (index === placedIndex) {
        return defaults.createPlacedObject(type, component.source === "presenter");
      }
      if (index === 0 && title !== null && this.getOptionType(project, type).kind === "text") {
        return JSON.stringify(title);
      }
      // Text that's optional is empty by default, which would be hard to find on a slide
      const isText = this.getOptionType(project, type).kind === "text";
      if (isOptional && !(isText && index < placedIndex)) {
        return undefined;
      }
      const code = defaults.create(type, parameter.name);
      if (code === null) {
        throw new EditorError(`${component.name} needs options that can only be set in code.`);
      }
      return code;
    });
    const lastIndex = codes.findLastIndex((code) => code !== undefined);
    return codes
      .slice(0, lastIndex + 1)
      .map((code) => code ?? "undefined")
      .join(", ");
  }

  private get ts(): TypeScript {
    return this.service!.ts;
  }

  /** Returns the components in an export, which could be an object that contains them. */
  private getComponentsIn(
    project: Project,
    symbol: ts.Symbol,
    exportPath: string[],
  ): Pick<ComponentSource, "description" | "exportPath" | "kind" | "resultKey" | "signature">[] {
    const type = this.getTypeOf(project, symbol);
    const signature = type.getCallSignatures()[0];
    if (signature === undefined) {
      // Only names like `Spark` are likely to contain components, rather than be values
      const isNamespace = exportPath.length === 1 && /^[A-Z]/.test(symbol.name);
      return isNamespace && type.flags & this.ts.TypeFlags.Object && !this.isCreated(project, type)
        ? type
            .getProperties()
            .flatMap((property) =>
              this.getComponentsIn(project, property, [...exportPath, property.name]),
            )
        : [];
    }

    const name = exportPath.at(-1)!;
    if (!/^[A-Z]|^default$/.test(name) || name === "Slide") {
      return [];
    }
    const result = this.getResult(project, signature.getReturnType());
    const defaults = new DefaultCode(this.ts, project, null, (importedName) => importedName);
    const isUsable = signature.parameters.every(
      (parameter) =>
        isOptionalParameter(this.ts, parameter) ||
        defaults.create(
          project.checker.getNonNullableType(this.getTypeOf(project, parameter)),
          parameter.name,
        ) !== null,
    );
    if (result === null || !isUsable || signature.getTypeParameters()) {
      return [];
    }
    const description = this.getDescription(project, this.getTarget(project, symbol));
    return [{ ...result, description, exportPath, signature }];
  }

  /** Returns where the slide or object is in what a component returns. */
  private getResult(
    project: Project,
    type: ts.Type,
  ): Pick<ComponentSource, "kind" | "resultKey"> | null {
    if (this.isAssignable(project, type, project.slideType)) {
      return { kind: "slide", resultKey: null };
    }
    if (this.isAssignable(project, type, project.objectType)) {
      return { kind: "object", resultKey: null };
    }
    const isAnimation = type.getProperty("isKey") !== undefined;
    if (
      !(type.flags & this.ts.TypeFlags.Object) ||
      project.checker.isArrayLikeType(type) ||
      isAnimation
    ) {
      return null;
    }
    const keys = type
      .getProperties()
      .filter((property) =>
        this.isAssignable(project, this.getTypeOf(project, property), project.objectType),
      )
      .map(({ name }) => name);
    const key = ["group", "grid"].find((name) => keys.includes(name)) ?? keys[0];
    return key === undefined ? null : { kind: "object", resultKey: key };
  }

  private isCreated(project: Project, type: ts.Type): boolean {
    return (
      this.isAssignable(project, type, project.slideType) ||
      this.isAssignable(project, type, project.objectType)
    );
  }

  private isAssignable({ checker }: Project, type: ts.Type, target: ts.Type): boolean {
    const { Any, Never, Unknown } = this.ts.TypeFlags;
    return !(type.flags & (Any | Never | Unknown)) && checker.isTypeAssignableTo(type, target);
  }

  private getOptions(project: Project, signature: ts.Signature): Option[] {
    const { checker } = project;
    return signature.parameters.flatMap((parameter, index): Option[] => {
      const type = checker.getNonNullableType(this.getTypeOf(project, parameter));
      const optionType = this.getOptionType(project, type);
      const defaults = getDefaultTexts(this.ts, parameter);
      const parameterOption: Option = {
        path: [index],
        name: parameter.name,
        description: this.getDescription(project, parameter),
        type: optionType,
        isRequired: !isOptionalParameter(this.ts, parameter),
        defaultText: null,
      };
      if (optionType.kind !== "other") {
        return [parameterOption];
      }
      if (!isOptionsObject(this.ts, checker, type) || this.isCreated(project, type)) {
        return parameterOption.isRequired ? [parameterOption] : [];
      }
      return checker
        .getPropertiesOfType(type)
        .filter(({ name }) => !IGNORED_OPTIONS.has(name))
        .map((property) => ({
          path: [index, property.name] as const,
          name: property.name,
          description: this.getDescription(project, property),
          type: this.getOptionType(
            project,
            checker.getNonNullableType(this.getTypeOf(project, property)),
          ),
          isRequired: !(property.flags & this.ts.SymbolFlags.Optional),
          defaultText: defaults.get(property.name) ?? null,
        }));
    });
  }

  private getOptionType(project: Project, type: ts.Type): OptionType {
    return getOptionType(this.ts, project, type);
  }

  private getTypeOf({ checker, mainFile }: Project, symbol: ts.Symbol): ts.Type {
    return checker.getTypeOfSymbolAtLocation(symbol, mainFile);
  }

  private getTarget({ checker }: Project, symbol: ts.Symbol): ts.Symbol {
    return symbol.flags & this.ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  }

  private getDescription({ checker }: Project, symbol: ts.Symbol): string {
    return this.ts.displayPartsToString(symbol.getDocumentationComment(checker));
  }

  private findNode<T extends ts.Node>(
    sourceFile: ts.SourceFile,
    start: number,
    end: number,
    isMatch: (node: ts.Node) => node is T,
  ): T | undefined {
    const find = (node: ts.Node): T | undefined => {
      if (node.getStart(sourceFile) > start || node.end < end) {
        return undefined;
      }
      const isSame = node.getStart(sourceFile) === start && node.end === end;
      return isSame && isMatch(node) ? node : this.ts.forEachChild(node, find);
    };
    return find(sourceFile);
  }

  /** Returns the project as its files are now, reusing as much as possible from last time. */
  private getProject(): Project {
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
    const { mainPath } = this;
    const { root } = this.files;
    const ts = loadTypeScript(root);

    const configPath = path.join(root, "tsconfig.json");
    const parseConfig = () =>
      existsSync(configPath)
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
    const { options } = parseConfig();
    const getMainCode = () =>
      [
        ...["presenter", ...getLibraries(root)].map(
          (name, index) => `import * as library${index} from ${JSON.stringify(name)};`,
        ),
        "declare const object: library0.SlideObject;",
        "declare const slide: library0.Slide;",
        "declare const animation: library0.UnitSlideAnimation;",
      ].join("\n");

    const languageService = ts.createLanguageService({
      getCompilationSettings: () => ({ ...options, noEmit: true, skipLibCheck: true }),
      getCurrentDirectory: () => root,
      getDefaultLibFileName: (settings) => ts.getDefaultLibFilePath(settings),
      getScriptFileNames: () => [...parseConfig().fileNames, mainPath],
      getScriptVersion: (file) =>
        file === mainPath
          ? getMainCode()
          : String(statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0),
      getScriptSnapshot: (file) => {
        const code = file === mainPath ? getMainCode() : ts.sys.readFile(file);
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
}

/** Writes code for values that a component needs. */
class DefaultCode {
  constructor(
    private readonly ts: TypeScript,
    private readonly project: Project,
    private readonly placement: Placement | null,
    private readonly addImport: (name: string) => string,
  ) {}

  /** Returns code for a value, or null if there's no way to choose one. */
  create(type: ts.Type, name: string, depth = 0): string | null {
    const { checker } = this.project;
    const optionType = getOptionType(this.ts, this.project, type);
    switch (optionType.kind) {
      case "string":
      case "text":
        return JSON.stringify(/^(content|text)$/.test(name) ? "Text" : getTitle(name));
      case "number":
        return String(this.createNumber(name));
      case "boolean":
        return "false";
      case "color":
        return `${this.addImport("Color")}.BLACK`;
      case "choice": {
        const { constant, value } = optionType.choices[0]!;
        return constant === null
          ? JSON.stringify(value)
          : `${this.addImport(constant.name)}.${constant.member}`;
      }
    }

    if (depth > MAX_DEPTH) {
      return null;
    }
    if (type.isUnion()) {
      for (const member of type.types) {
        const code = this.create(member, name, depth + 1);
        if (code !== null) {
          return code;
        }
      }
      return null;
    }
    if (checker.isTupleType(type)) {
      const items = checker
        .getTypeArguments(type as ts.TypeReference)
        .map((itemType) => this.create(itemType, name, depth + 1));
      return items.includes(null) ? null : `[${items.join(", ")}]`;
    }
    if (checker.isArrayLikeType(type)) {
      const itemType = checker.getIndexTypeOfType(type, this.ts.IndexKind.Number);
      return itemType ? this.createList(checker.getNonNullableType(itemType), name, depth) : null;
    }
    if (!isOptionsObject(this.ts, checker, type)) {
      return null;
    }
    return this.createObject(type, depth, []);
  }

  /** Whether an object has properties that say where something is. */
  canPlace(type: ts.Type): boolean {
    return this.getPlacedKey(type) !== null;
  }

  /** Returns code for an object that has everything it requires, and puts something in place. */
  createPlacedObject(type: ts.Type, isFromPresenter: boolean): string {
    const { checker } = this.project;
    const key = this.getPlacedKey(type);
    const properties = this.getPlacedProperties(
      key === "" || key === null
        ? type
        : checker.getNonNullableType(this.getPropertyType(type, key)!),
      isFromPresenter,
    );
    const placed = key ? [`${key}: { ${properties.join(", ")} }`] : properties;
    // Something that starts out hidden couldn't be seen to move or configure it
    const shown = checker
      .getPropertiesOfType(type)
      .filter(({ name }) => /^show\w*AtStart$/.test(name))
      .map(({ name }) => `${name}: true`);
    const extra = [...placed, ...shown];
    return this.createObject(type, 0, extra) ?? `{ ${extra.join(", ")} }`;
  }

  /** Returns where an object has a position: in itself, in one of its properties, or nowhere. */
  private getPlacedKey(type: ts.Type): string | null {
    const { checker } = this.project;
    if (!isOptionsObject(this.ts, checker, type)) {
      return null;
    }
    const hasPosition = (candidate: ts.Type) =>
      [
        ["x", "y"],
        ["startX", "startY", "endX", "endY"],
      ].some((keys) => keys.every((key) => candidate.getProperty(key) !== undefined));
    if (hasPosition(type)) {
      return "";
    }
    const keys = ["groupProps", "gridProps", "props"].filter((key) => {
      const propertyType = this.getPropertyType(type, key);
      return propertyType && hasPosition(checker.getNonNullableType(propertyType));
    });
    return keys[0] ?? null;
  }

  private getPlacedProperties(type: ts.Type, isFromPresenter: boolean): string[] {
    const { height, width, x, y } = this.placement!;
    const has = (key: string) => type.getProperty(key) !== undefined;
    if (has("startX")) {
      const startX = Math.round(x - width / 2);
      return [`startX: ${startX}`, `startY: ${y}`, `endX: ${startX + width}`, `endY: ${y}`];
    }
    return [
      ...(has("anchor") ? [`anchor: ${this.addImport("Anchor")}.CENTER`] : []),
      `x: ${x}`,
      `y: ${y}`,
      // Text and libraries' own components have sizes that already make sense
      ...(isFromPresenter && has("height") && !has("text")
        ? [`width: ${width}`, `height: ${height}`]
        : []),
      ...(isFromPresenter && has("radius") ? [`radius: ${Math.round(height / 2)}`] : []),
    ];
  }

  private createObject(type: ts.Type, depth: number, placed: string[]): string | null {
    const { checker } = this.project;
    const placedKeys = placed.map((property) => property.split(":")[0]);
    const properties = checker
      .getPropertiesOfType(type)
      .filter(
        ({ flags, name }) => !(flags & this.ts.SymbolFlags.Optional) && !placedKeys.includes(name),
      )
      .map((property) => {
        const propertyType = checker.getNonNullableType(
          checker.getTypeOfSymbolAtLocation(property, this.project.mainFile),
        );
        const code = this.create(propertyType, property.name, depth + 1);
        return code && `${property.name}: ${code}`;
      });
    const items = [...properties, ...placed];
    return items.includes(null) ? null : items.length === 0 ? "{}" : `{ ${items.join(", ")} }`;
  }

  private createList(itemType: ts.Type, name: string, depth: number): string | null {
    const { checker } = this.project;
    const { kind } = getOptionType(this.ts, this.project, itemType);
    if (kind === "number") {
      return "[1, 2, 3]";
    }
    if (kind === "string" || kind === "text") {
      return `["A", "B", "C"]`;
    }
    const item = this.create(itemType, name.replace(/s$/, ""), depth + 1);
    const count = checker.isArrayLikeType(itemType) ? 2 : 1;
    return item && `[${Array(count).fill(item).join(", ")}]`;
  }

  private createNumber(name: string): number {
    const { height, width, x, y } = this.placement ?? { x: 0, y: 0, width: 100, height: 100 };
    const numbers: Record<string, number> = {
      x,
      y,
      width,
      height,
      startX: Math.round(x - width / 2),
      startY: y,
      endX: Math.round(x + width / 2),
      endY: y,
    };
    return numbers[name] ?? 1;
  }

  private getPropertyType(type: ts.Type, key: string): ts.Type | null {
    const symbol = type.getProperty(key);
    const { checker, mainFile } = this.project;
    return symbol ? checker.getTypeOfSymbolAtLocation(symbol, mainFile) : null;
  }
}

function getOptionType(ts: TypeScript, project: Project, type: ts.Type): OptionType {
  const { checker, constants } = project;
  const { BooleanLike, NumberLike, StringLike } = ts.TypeFlags;
  if (checker.isArrayType(type)) {
    const item = getListItemType(
      ts,
      project,
      checker.getTypeArguments(type as ts.TypeReference)[0],
    );
    return item === null ? { kind: "other" } : { kind: "list", item };
  }
  if (type.aliasSymbol?.name === "TextContent") {
    return { kind: "text" };
  }
  const types = type.isUnion() ? type.types : [type];
  if (types.every(({ flags }) => flags & BooleanLike)) {
    return { kind: "boolean" };
  }
  const values = types.map(getLiteralValue);
  if (values.every((value) => value !== null)) {
    const constant = constants.find(({ members }) => values.every((value) => members.has(value)));
    return {
      kind: "choice",
      choices: values.map((value) => ({
        value,
        constant: constant ? { name: constant.name, member: constant.members.get(value)! } : null,
      })),
    };
  }
  if (types.every(({ flags }) => flags & NumberLike)) {
    return { kind: "number" };
  }
  if (
    types.some(({ flags }) => flags & StringLike) &&
    !types.some(({ flags }) => flags & NumberLike)
  ) {
    return { kind: "string" };
  }
  const isColor =
    !checker.isArrayLikeType(type) &&
    ["red", "green", "blue", "alpha"].every((key) => type.getProperty(key) !== undefined);
  return { kind: isColor ? "color" : "other" };
}

/** The most fields that a list's records can have to be edited as a table. */
const MAX_RECORD_FIELDS = 6;

/** Returns what a list's items are, if they're simple enough to edit in a table. */
function getListItemType(
  ts: TypeScript,
  project: Project,
  type: ts.Type | undefined,
): ListItemType | null {
  const getPlainKind = (candidate: ts.Type) => {
    const { kind } = getOptionType(ts, project, project.checker.getNonNullableType(candidate));
    return kind === "string" || kind === "number" || kind === "boolean" ? kind : null;
  };
  if (type === undefined) {
    return null;
  }
  const kind = getPlainKind(type);
  if (kind !== null) {
    return { kind };
  }
  const { checker } = project;
  if (!isOptionsObject(ts, checker, type)) {
    return null;
  }
  const fields = checker.getPropertiesOfType(type).map((property) => ({
    name: property.name,
    kind: getPlainKind(checker.getTypeOfSymbolAtLocation(property, project.mainFile)),
  }));
  return fields.length <= MAX_RECORD_FIELDS && fields.every((field) => field.kind !== null)
    ? {
        kind: "record",
        fields: fields as { name: string; kind: "string" | "number" | "boolean" }[],
      }
    : null;
}

/** Whether a type is for an object that has options in it, as opposed to a list or a function. */
function isOptionsObject(ts: TypeScript, checker: ts.TypeChecker, type: ts.Type): boolean {
  return ((type.flags & ts.TypeFlags.Object || type.isIntersection()) &&
    !checker.isArrayLikeType(type) &&
    type.getCallSignatures().length === 0 &&
    type.getProperties().length > 0 &&
    !type.isClass() &&
    !/^(RegExp|Map|Set|Date|HTML\w*|Promise)$/.test(type.symbol?.name ?? "")) as boolean;
}

function getLiteralValue(type: ts.Type): string | number | null {
  return type.isStringLiteral() || type.isNumberLiteral() ? type.value : null;
}

function isOptionalParameter(ts: TypeScript, parameter: ts.Symbol): boolean {
  const declaration = parameter.valueDeclaration;
  return (
    declaration !== undefined &&
    ts.isParameter(declaration) &&
    (declaration.questionToken !== undefined ||
      declaration.initializer !== undefined ||
      declaration.dotDotDotToken !== undefined)
  );
}

/** Returns code for the default values of a parameter's properties, from how it's destructured. */
function getDefaultTexts(ts: TypeScript, parameter: ts.Symbol): Map<string, string> {
  const declaration = parameter.valueDeclaration;
  const texts = new Map<string, string>();
  if (declaration === undefined || !ts.isParameter(declaration)) {
    return texts;
  }
  const addPattern = (pattern: ts.BindingName) => {
    if (ts.isObjectBindingPattern(pattern)) {
      for (const { initializer, name, propertyName } of pattern.elements) {
        if (initializer !== undefined) {
          texts.set((propertyName ?? name).getText(), initializer.getText());
        }
      }
    }
  };
  addPattern(declaration.name);

  const { body } = declaration.parent as ts.FunctionDeclaration;
  for (const statement of body && ts.isBlock(body) ? body.statements : []) {
    if (ts.isVariableStatement(statement)) {
      for (const { initializer, name } of statement.declarationList.declarations) {
        if (initializer?.getText() === declaration.name.getText()) {
          addPattern(name);
        }
      }
    }
  }
  return texts;
}

/** Returns a name like `barColor` as words, like “Bar color”. */
function getTitle(name: string): string {
  const words = name.replace(
    /([a-z\d])([A-Z])/g,
    (_, a: string, b: string) => `${a} ${b.toLowerCase()}`,
  );
  return words === "" ? "Text" : words[0]!.toUpperCase() + words.slice(1);
}

/** Returns the packages that a presentation uses which are themselves made for Presenter.js. */
function getLibraries(root: string): string[] {
  const { dependencies } = readPackage(root);
  return Object.keys(dependencies ?? {}).filter((name) => {
    const directory = path.join(root, "node_modules", name);
    if (name === "presenter" || !existsSync(directory)) {
      return false;
    }
    const library = readPackage(realpathSync(directory));
    return "presenter" in { ...library.dependencies, ...library.peerDependencies };
  });
}

function readPackage(directory: string): {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
} {
  try {
    return JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8"));
  } catch {
    return {};
  }
}

function loadTypeScript(root: string): TypeScript {
  const require = createRequire(path.join(root, "package.json"));
  try {
    return require("typescript");
  } catch (cause) {
    throw new EditorError("Adding components requires TypeScript to be installed.", { cause });
  }
}
