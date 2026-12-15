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

/** Returns where code names variables, not including the names of properties. */
export function getVariables(root: Node): Variable[] {
  const variables: Variable[] = [];
  walk(root, (node, parent) => {
    const isKey =
      (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) ||
      (parent?.type === "ObjectProperty" &&
        parent.key === node &&
        !parent.computed &&
        !parent.shorthand) ||
      // Like `logo2` in `export { logo as logo2 }`, which is what another file calls it
      (parent?.type === "ExportSpecifier" &&
        parent.exported === node &&
        (parent.local as Located).start !== (node as Located).start) ||
      (parent?.type === "ImportSpecifier" &&
        parent.imported === node &&
        (parent.local as Located).start !== (node as Located).start);
    if (node.type === "Identifier" && !isKey) {
      variables.push(node as Variable);
    }
  });
  return variables;
}

/** Returns code for an expression with different names for some of the variables in it. */
export function renameInExpression(code: string, names: ReadonlyMap<string, string>): string {
  if (![...names].some(([name, newName]) => name !== newName && code.includes(name))) {
    return code;
  }
  const expression = parseExpression(code, { plugins: ["typescript"] });
  const output = new MagicString(code);
  // A property like `{ color }` has its key and its value in the same place
  const variables = new Map(getVariables(expression).map((variable) => [variable.start, variable]));
  for (const { end, name, start } of variables.values()) {
    const newName = names.get(name);
    if (newName !== undefined && newName !== name) {
      output.update(start, end, newName);
    }
  }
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
