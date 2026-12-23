import { parse, parseExpression } from "@babel/parser";
import type { File, Node } from "@babel/types";
import MagicString from "magic-string";

export type { Node };

/** A node whose position in its file is known, which is every node that comes from the parser. */
export type Located<T extends Node = Node> = T & { start: number; end: number };

export function parseSource(code: string, file: string): File {
  return parse(code, {
    sourceType: "module",
    plugins: [
      "typescript",
      "decorators-legacy",
      "explicitResourceManagement",
      ...(/x$/.test(file) ? (["jsx"] as const) : []),
    ],
  });
}

const IGNORED_KEYS = new Set([
  "loc",
  "extra",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);

export function getChildNodes(node: Node): Node[] {
  return Object.entries(node).flatMap(([key, value]) =>
    IGNORED_KEYS.has(key) ? [] : (Array.isArray(value) ? value : [value]).filter(isNode),
  );
}

/** Visits a node and everything in it. Skips what's inside a node if `visit` returns `false`. */
export function walk(node: Node, visit: (node: Node, parent: Node | null) => boolean | void) {
  function walkNode(current: Node, parent: Node | null) {
    if (visit(current, parent) !== false) {
      getChildNodes(current).forEach((child) => walkNode(child, current));
    }
  }
  walkNode(node, null);
}

export type Variable = Located<Extract<Node, { type: "Identifier" }>>;

/**
 * Whether an identifier names a variable, where it's declared or used, rather than being something
 * else that has a name, like a property, a method, a label, or a type.
 */
export function isReference(node: Node, parent: Node | null): boolean {
  if (node.type !== "Identifier") {
    return false;
  }
  switch (parent?.type) {
    case undefined:
      return true;
    case "MemberExpression":
    case "OptionalMemberExpression":
      return parent.object === node || parent.computed;
    case "ObjectProperty":
      // `{ x }` has a key and a value in the same place, and the value is the variable
      return parent.value === node || (parent.computed && parent.key === node);
    case "ObjectMethod":
    case "ClassMethod":
    case "ClassPrivateMethod":
    case "ClassProperty":
    case "ClassPrivateProperty":
    case "ClassAccessorProperty":
    case "TSPropertySignature":
    case "TSMethodSignature":
      return parent.key !== node || (parent as { computed?: boolean }).computed === true;
    case "TSQualifiedName":
      return parent.left === node;
    // Like `logo` in `export { logo as brand }`, rather than `brand`, which other files use
    case "ExportSpecifier":
      return parent.local === node;
    case "ImportSpecifier":
      return parent.local === node;
    case "TSTypeReference":
    case "TSExpressionWithTypeArguments":
    case "TSInterfaceDeclaration":
    case "TSTypeAliasDeclaration":
    case "TSEnumMember":
    case "TSFunctionType":
    case "TSConstructorType":
    case "TSCallSignatureDeclaration":
    case "TSConstructSignatureDeclaration":
    case "TSIndexSignature":
    case "TSDeclareFunction":
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
    case "MetaProperty":
      return false;
    default:
      return true;
  }
}

/** Whether a statement exports what another file exports, which isn't a variable in this one. */
export function isReexport(node: Node): boolean {
  return node.type === "ExportNamedDeclaration" && node.source != null;
}

/** Whether an identifier names a type, like `SlideObject` in `const objects: SlideObject[]`. */
export function isTypeName(node: Node, parent: Node | null): boolean {
  switch (parent?.type) {
    case "TSTypeReference":
      return parent.typeName === node;
    case "TSExpressionWithTypeArguments":
      return parent.expression === node;
    default:
      return false;
  }
}

/** Returns where code names variables, not including the names of properties. */
export function getVariables(root: Node): Variable[] {
  const variables: Variable[] = [];
  walk(root, (node, parent) => {
    if (isReference(node, parent)) {
      variables.push(node as Variable);
    }
    return !isReexport(node);
  });
  return variables;
}

/** Returns what to write where a variable is used, for it to have a new name. */
export function getRenamedCode(parent: Node | null, name: string, newName: string): string {
  // A property like `{ color }` keeps its key
  return parent?.type === "ObjectProperty" && parent.shorthand ? `${name}: ${newName}` : newName;
}

/** Returns code for an expression with different names for some of the variables in it. */
export function renameInExpression(code: string, names: ReadonlyMap<string, string>): string {
  if (![...names].some(([name, newName]) => name !== newName && code.includes(name))) {
    return code;
  }
  const expression = parseExpression(code, { plugins: ["typescript"] });
  const output = new MagicString(code);
  walk(expression, (node, parent) => {
    const newName = isReference(node, parent) && names.get((node as Variable).name);
    if (newName && newName !== (node as Variable).name) {
      const { end, name, start } = node as Variable;
      output.update(start, end, getRenamedCode(parent, name, newName));
    }
  });
  return output.toString();
}

/** Returns the expression within any type assertions, like `as const`. */
export function withoutTypes(node: Node): Located {
  switch (node.type) {
    case "TSAsExpression":
    case "TSNonNullExpression":
    case "TSSatisfiesExpression":
    case "TSTypeAssertion":
    case "ParenthesizedExpression":
      return withoutTypes(node.expression);
    default:
      return node as Located;
  }
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value && "start" in value;
}
