import path from "path";

import type ts from "typescript";

import { OptionType, Placement } from "../shared/protocol";
import {
  BehaviorSource,
  ComponentSource,
  getDefaultTexts,
  getOptionType,
  isOptionalParameter,
  isOptionsObject,
  MethodSource,
  Option,
  Project,
  TypeScript,
} from "./componentTypes";
import { DefaultCode } from "./DefaultCode";
import { EditorError } from "./EditorError";
import { normalizePath } from "./fileSystem";
import {
  ANIMATION_OPTIONS_INDEXES,
  IGNORED_OPTIONS,
  PRESENTER,
  PRESENTER_COMPONENTS,
  PRESENTER_ENTRY_COMPONENTS,
  STARTER_PROPERTIES,
} from "./presenterApi";
import { SourceFiles } from "./SourceFiles";
import { TypeScriptProject } from "./TypeScriptProject";

export type { BehaviorSource, ComponentSource, MethodSource, Option };

/** How a call that creates a slide could have more added to it. */
export interface SlideCall {
  /** The argument that adds to the slide, like `Partial<Slide>`, if the function has one */
  readonly extension: number | null;
  /** Code for each parameter that's left out, which is its default if that's a plain value */
  readonly fillers: string[];
  /** Whether it's given a slide, so that it changes a slide rather than creating one */
  readonly takesSlide: boolean;
  /** The function, if it's in the presentation's own code and could be given an extension */
  readonly template: {
    readonly file: string;
    /** Where it starts, including anything before it like `export` */
    readonly start: number;
    readonly end: number;
  } | null;
}

/** Finds the components that a presentation could use, based on their types. */
export class ComponentCatalog {
  private readonly project: TypeScriptProject;
  /** The components that were found in a version of the project */
  private components: { program: ts.Program; components: ComponentSource[] } | null = null;

  constructor(private readonly files: SourceFiles) {
    this.project = new TypeScriptProject(files.root);
  }

  /** Takes note of a file that's been added, removed, or changed, in case it changes the project. */
  noticeFile(file: string, change: "add" | "unlink" | "change"): void {
    this.project.noticeFile(file, change);
  }

  getComponents(): ComponentSource[] {
    const project = this.getProject();
    if (this.components?.program !== project.program) {
      this.components = { program: project.program, components: this.findComponents(project) };
    }
    return this.components.components;
  }

  private findComponents(project: Project): ComponentSource[] {
    const { checker, mainFile, packages, program } = project;

    const packageSymbols = packages.flatMap((name, index) => {
      const statement = mainFile.statements[index] as ts.ImportDeclaration;
      const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
      // Parts of Presenter.js that are imported on their own still count as Presenter.js
      const library = name in PRESENTER_ENTRY_COMPONENTS ? PRESENTER.package : name;
      return symbol ? [{ symbol, source: name, isPackage: true, library }] : [];
    });
    const fileSymbols = program.getRootFileNames().flatMap((fileName) => {
      const sourceFile = this.project.isMainFile(fileName)
        ? undefined
        : program.getSourceFile(fileName);
      const symbol = sourceFile && checker.getSymbolAtLocation(sourceFile);
      // TypeScript's file names use forward slashes, even on Windows
      const file = normalizePath(fileName);
      return symbol && this.files.getLibraryName(file) === null
        ? [{ symbol, source: file, isPackage: false, library: null }]
        : [];
    });

    return [...fileSymbols, ...packageSymbols].flatMap(({ library, symbol, ...source }) =>
      checker.getExportsOfModule(symbol).flatMap((exported) =>
        this.getComponentsIn(project, exported, [exported.name]).flatMap((component) => {
          const { exportPath } = component;
          // Presenter.js only offers some of what it exports as components
          const offered =
            source.source === PRESENTER.package
              ? PRESENTER_COMPONENTS
              : PRESENTER_ENTRY_COMPONENTS[source.source];
          if (offered !== undefined && !offered.includes(exportPath[0]!)) {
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
    const functionName = this.ts.isFunctionDeclaration(declaration) ? declaration.name?.text : "";
    // The presentation's options, like its title, are only set where it's created
    const isPresentation = functionName === "Presentation";
    const animationIndex = ANIMATION_OPTIONS_INDEXES[functionName ?? ""];
    if (isFromPresenter && !isSlide && !isPresentation && animationIndex === undefined) {
      // These are configured by changing the object's own properties
      return null;
    }
    const options = this.getOptions(project, signature).filter(
      ({ path }) => !isFromPresenter || animationIndex === undefined || path[0] === animationIndex,
    );
    return options.length === 0 ? null : options;
  }

  /**
   * Returns how a call that creates a slide could have more objects and animations added to it,
   * or null if it doesn't return a slide.
   */
  getSlideCall(file: string, start: number, end: number): SlideCall | null {
    const project = this.getProject();
    const { checker, program, slideType } = project;
    const sourceFile = program.getSourceFile(file);
    const call = sourceFile && this.findNode(sourceFile, start, end, this.ts.isCallExpression);
    const signature = call && checker.getResolvedSignature(call);
    if (!signature || !this.isAssignable(project, signature.getReturnType(), slideType)) {
      return null;
    }
    const types = signature.parameters.map((parameter) =>
      checker.getNonNullableType(this.getTypeOf(project, parameter)),
    );
    const extension = types.findIndex((type) => this.isSlideExtension(project, type));
    const { Any, Unknown } = this.ts.TypeFlags;
    const takesSlide = types.some(
      (type, index) =>
        index !== extension &&
        !(type.flags & (Any | Unknown)) &&
        checker.isTypeAssignableTo(slideType, type),
    );
    const declaration = signature.declaration;
    const declarationFileName = declaration?.getSourceFile().fileName;
    const declarationFile =
      declarationFileName === undefined ? undefined : normalizePath(declarationFileName);
    const isChangeable =
      declaration !== undefined &&
      declarationFile !== undefined &&
      (this.ts.isFunctionDeclaration(declaration) ||
        this.ts.isFunctionExpression(declaration) ||
        this.ts.isArrowFunction(declaration)) &&
      declaration.body !== undefined &&
      !declaration.parameters.some(({ dotDotDotToken }) => dotDotDotToken !== undefined) &&
      this.files.getLibraryName(declarationFile) === null &&
      this.files.isEditable(declarationFile);
    const fillers = signature.parameters.map(({ valueDeclaration }) => {
      const initializer =
        valueDeclaration && this.ts.isParameter(valueDeclaration)
          ? valueDeclaration.initializer
          : undefined;
      return initializer && this.isPlainValue(initializer) ? initializer.getText() : "undefined";
    });
    return {
      extension: extension === -1 ? null : extension,
      fillers,
      takesSlide,
      template: isChangeable
        ? {
            file: declarationFile,
            start: declaration.getStart(),
            end: declaration.end,
          }
        : null,
    };
  }

  /** Whether the version of Presenter.js that the presentation uses exports something. */
  hasPresenterExport(name: string): boolean {
    const { checker, mainFile } = this.getProject();
    const statement = mainFile.statements[0] as ts.ImportDeclaration;
    const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
    return symbol !== undefined && checker.getExportsOfModule(symbol).some((s) => s.name === name);
  }

  private isPlainValue(node: ts.Expression): boolean {
    const { SyntaxKind } = this.ts;
    return (
      this.ts.isStringLiteral(node) ||
      this.ts.isNumericLiteral(node) ||
      [SyntaxKind.NullKeyword, SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword].includes(node.kind)
    );
  }

  /** Whether a parameter's type is more for a slide, like `Partial<Slide>`, with optional objects. */
  private isSlideExtension(project: Project, type: ts.Type): boolean {
    const { checker, objectType } = project;
    const objects = checker.getPropertyOfType(type, "objects");
    if (objects === undefined || !(objects.flags & this.ts.SymbolFlags.Optional)) {
      return false;
    }
    const list = checker.getNonNullableType(this.getTypeOf(project, objects));
    const item = checker.getIndexTypeOfType(list, this.ts.IndexKind.Number);
    return item !== undefined && this.isAssignable(project, objectType, item);
  }

  /** Returns the functions of a variable that return animations, and that can be called as is. */
  getAnimationMethods(file: string, start: number, end: number): MethodSource[] {
    const project = this.getProject();
    const type = this.findVariableType(project, file, start, end);
    if (
      type === null ||
      !isOptionsObject(this.ts, project.checker, type) ||
      this.isCreated(project, type)
    ) {
      return [];
    }
    return type.getProperties().flatMap((property) => {
      const signature = this.getTypeOf(project, property).getCallSignatures()[0];
      const method = signature && this.createMethod(project, property, signature, 0);
      return method ? [{ ...method, name: property.name }] : [];
    });
  }

  /**
   * Returns the behaviors that a file could give an object: functions from the modules it imports,
   * and from libraries, that take the object first and return animations. They're exported with
   * capitalized names like components, either on their own like `Behavior(object)`, or as part of a
   * component for the kind of object they suit, like `ObjectType.behavior(object)`.
   */
  getBehaviors(file: string, start: number, end: number): BehaviorSource[] {
    const project = this.getProject();
    const { checker, mainFile, packages, program } = project;
    const objectType = this.findVariableType(project, file, start, end);
    const sourceFile = program.getSourceFile(file);
    if (objectType === null || sourceFile === undefined || !this.isCreated(project, objectType)) {
      return [];
    }

    const getModules = (statements: readonly ts.Statement[], file: ts.SourceFile) =>
      statements.flatMap((statement) => {
        if (!this.ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) {
          return [];
        }
        const source = (statement.moduleSpecifier as ts.StringLiteral).text;
        const symbol = checker.getSymbolAtLocation(statement.moduleSpecifier);
        // Presenter.js's own animations are offered already
        const isPresenter = source === PRESENTER.package || source in PRESENTER_ENTRY_COMPONENTS;
        return symbol === undefined ||
          isPresenter ||
          (file !== sourceFile && source.startsWith("."))
          ? []
          : [{ source, symbol }];
      });
    const modules = [
      ...getModules(sourceFile.statements, sourceFile),
      ...getModules(mainFile.statements, mainFile),
    ].filter(
      (module, index, all) => all.findIndex(({ symbol }) => symbol === module.symbol) === index,
    );

    const behaviors = new Map<string, BehaviorSource>();
    for (const { source, symbol } of modules) {
      const library = source.startsWith(".") ? null : getPackageName(source);
      for (const exported of checker.getExportsOfModule(symbol)) {
        if (!/^[A-Z]/.test(exported.name) || behaviors.has(exported.name)) {
          continue;
        }
        const add = (property: ts.Symbol, member: string | null) => {
          const name = member === null ? exported.name : `${exported.name}.${member}`;
          for (const signature of this.getTypeOf(project, property).getCallSignatures()) {
            const [first] = signature.parameters;
            const firstType = first && checker.getNonNullableType(this.getTypeOf(project, first));
            const accepted = firstType && (checker.getBaseConstraintOfType(firstType) ?? firstType);
            const method =
              accepted &&
              this.isAssignable(project, objectType, accepted) &&
              this.createMethod(project, property, signature, 1);
            if (method && !behaviors.has(name)) {
              behaviors.set(name, {
                ...method,
                name,
                source,
                exportName: exported.name,
                member,
                library,
              });
            }
          }
        };
        const target = this.getTarget(project, exported);
        add(target, null);
        // A component's own behaviors, like `Character.behavior`
        const type = this.getTypeOf(project, target);
        if (type.getCallSignatures().length > 0) {
          for (const property of type.getProperties()) {
            add(property, property.name);
          }
        }
      }
    }
    return [...behaviors.values()];
  }

  /** Returns the type of a variable, given where its name is. */
  private findVariableType(
    project: Project,
    file: string,
    start: number,
    end: number,
  ): ts.Type | null {
    const sourceFile = project.program.getSourceFile(file);
    const name = sourceFile && this.findNode(sourceFile, start, end, this.ts.isIdentifier);
    return name === undefined ? null : project.checker.getTypeAtLocation(name);
  }

  /**
   * Describes how to call a function that returns animations, or returns null if it doesn't or its
   * arguments can't be made. The first of its parameters that are given here are skipped.
   */
  private createMethod(
    project: Project,
    symbol: ts.Symbol,
    signature: ts.Signature,
    givenCount: number,
  ): Omit<MethodSource, "name"> | null {
    const { animationType, checker } = project;
    const result = signature.getReturnType();
    const isList = checker.isArrayLikeType(result);
    const itemType = isList ? checker.getIndexTypeOfType(result, this.ts.IndexKind.Number) : result;
    if (result.isUnion() || !itemType || !this.isAssignable(project, itemType, animationType)) {
      return null;
    }
    const parameters = signature.parameters.slice(givenCount).map((parameter) => ({
      name: parameter.name,
      type: checker.getNonNullableType(this.getTypeOf(project, parameter)),
      isOptional: isOptionalParameter(this.ts, parameter),
    }));
    // Options like `{ delay }` say when it starts
    const timingIndex = parameters.findIndex(
      ({ isOptional, type }) =>
        isOptional &&
        isOptionsObject(this.ts, checker, type) &&
        type.getProperty("delay") !== undefined,
    );
    const createArguments = (addImport: (name: string) => string, delay?: number) => {
      const defaults = new DefaultCode(this.ts, project, null, addImport);
      const codes = parameters.map(({ isOptional, name, type }, index) =>
        index === timingIndex && delay !== undefined && delay > 0
          ? `{ delay: ${delay} }`
          : isOptional
            ? undefined
            : defaults.create(type, name),
      );
      const lastIndex = codes.findLastIndex((code) => code !== undefined);
      return codes.includes(null)
        ? null
        : codes.slice(0, lastIndex + 1).map((code) => code ?? "undefined");
    };
    return createArguments((name) => name) === null
      ? null
      : {
          // A function that's part of a component, like `Character.behavior`, is described where it's written
          description:
            this.getDescription(project, symbol) ||
            this.ts.displayPartsToString(signature.getDocumentationComment(project.checker)),
          isList,
          createArguments: (addImport, delay) =>
            (createArguments(addImport, delay) ?? []).join(", "),
        };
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
        const isFromPresenter = component.source === PRESENTER.package;
        const starter = isFromPresenter ? STARTER_PROPERTIES[component.exportPath[0]!] : undefined;
        return defaults.createPlacedObject(type, isFromPresenter, starter);
      }
      if (
        index === 0 &&
        title !== null &&
        ["text", "string"].includes(this.getOptionType(project, type).kind)
      ) {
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
    return this.project.ts;
  }

  private getProject(): Project {
    return this.project.getProject();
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
    if (!/^[A-Z]|^default$/.test(name) || name === PRESENTER.slide) {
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
      const fullType = checker.getNonNullableType(this.getTypeOf(project, parameter));
      // An animation's options can be only a duration
      const type =
        (fullType.isUnion() &&
          fullType.types.length === 2 &&
          fullType.types.find((other) => other.getProperty("duration") !== undefined)) ||
        fullType;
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
}

/** Returns the package that a module is in, like `foo` for `foo/bar`. */
function getPackageName(source: string): string {
  const parts = source.split("/");
  return parts.slice(0, source.startsWith("@") ? 2 : 1).join("/");
}
