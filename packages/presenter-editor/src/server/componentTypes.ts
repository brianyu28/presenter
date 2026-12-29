import type ts from "typescript";

import { PRESENTER } from "./presenterApi";
import {
  AnimationMethod,
  Component,
  ListItemType,
  OptionPath,
  OptionType,
} from "../shared/protocol";

export type TypeScript = typeof ts;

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
export interface MethodSource extends Omit<AnimationMethod, "library"> {
  /** Whether it returns a list of animations, rather than only one */
  readonly isList: boolean;
  /** Code for the arguments after any that are given, starting `delay` milliseconds in if it can */
  createArguments(addImport: (name: string) => string, delay?: number): string;
}

/** A function exported by a module, which gives an object animations, like `Character.behavior(object)`. */
export interface BehaviorSource extends MethodSource {
  /** The module that exports it, as the file that uses it imports it */
  readonly source: string;
  readonly exportName: string;
  /** The function, if it's part of what's exported, like `behavior` in `Character.behavior` */
  readonly member: string | null;
  /** The package that it comes from, or null if it's from the presentation */
  readonly library: string | null;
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
export interface Project {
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

/** Values that options can have instead of their usual kind, which are only set in code */
const OTHER_VALUES: ReadonlySet<string | undefined> = new Set([
  "LinearGradient",
  "LiveValue",
  "Variable",
]);

/**
 * Returns what kind of value an option has, which says how it can be edited. An option that could
 * also be something else, like a live value from the audience, is edited as the kind that it usually is.
 */
export function getOptionType(ts: TypeScript, project: Project, fullType: ts.Type): OptionType {
  const { checker, constants } = project;
  const types = (fullType.isUnion() ? fullType.types : [fullType]).filter(
    ({ aliasSymbol, symbol }) => !OTHER_VALUES.has((aliasSymbol ?? symbol)?.name),
  );
  if (types.length === 0) {
    return { kind: "other" };
  }
  const [type = fullType] = types.length === 1 ? types : [];
  const { BooleanLike, NumberLike, StringLike } = ts.TypeFlags;
  if (checker.isArrayType(type)) {
    const item = getListItemType(
      ts,
      project,
      checker.getTypeArguments(type as ts.TypeReference)[0],
    );
    return item === null ? { kind: "other" } : { kind: "list", item };
  }
  if (types.length === 1 && type.symbol?.name === PRESENTER.matchTransition) {
    return { kind: "transition" };
  }
  if (type.aliasSymbol?.name === "TextContent" || isTextContent(ts, checker, types)) {
    return { kind: "text" };
  }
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

/**
 * Whether a type is text, or could be a number instead, like the first argument of `Text`.
 * TypeScript flattens unions like `TextContent | number`, losing the name `TextContent`, so text is
 * recognized as a string along with lists of paragraphs.
 */
function isTextContent(ts: TypeScript, checker: ts.TypeChecker, types: ts.Type[]): boolean {
  const { NumberLike, StringLike } = ts.TypeFlags;
  const others = types.filter(({ flags }) => !(flags & NumberLike));
  const lists = others.filter((type) => checker.isArrayType(type));
  const isParagraphList = (list: ts.Type) => {
    const [item] = checker.getTypeArguments(list as ts.TypeReference);
    const items = item?.isUnion() ? item.types : item ? [item] : [];
    return items.some((member) => member.getProperty("units") !== undefined);
  };
  return (
    others.some(({ flags }) => flags & StringLike) &&
    lists.length > 0 &&
    lists.every(isParagraphList) &&
    others.every((type) => type.flags & StringLike || lists.includes(type))
  );
}

/** Whether a type is for an object that has options in it, as opposed to a list or a function. */
export function isOptionsObject(ts: TypeScript, checker: ts.TypeChecker, type: ts.Type): boolean {
  if (type.isUnion()) {
    return type.types.every((member) => isOptionsObject(ts, checker, member));
  }
  return ((type.flags & ts.TypeFlags.Object || type.isIntersection()) &&
    !checker.isArrayLikeType(type) &&
    type.getCallSignatures().length === 0 &&
    type.getProperties().length > 0 &&
    !type.isClass() &&
    !/^(RegExp|Map|Set|Date|HTML\w*|Promise)$/.test(type.symbol?.name ?? "")) as boolean;
}

export function getLiteralValue(type: ts.Type): string | number | null {
  return type.isStringLiteral() || type.isNumberLiteral() ? type.value : null;
}

export function isOptionalParameter(ts: TypeScript, parameter: ts.Symbol): boolean {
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
export function getDefaultTexts(ts: TypeScript, parameter: ts.Symbol): Map<string, string> {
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
export function getTitle(name: string): string {
  const words = name.replace(
    /([a-z\d])([A-Z])/g,
    (_, a: string, b: string) => `${a} ${b.toLowerCase()}`,
  );
  return words === "" ? "Text" : words[0]!.toUpperCase() + words.slice(1);
}
