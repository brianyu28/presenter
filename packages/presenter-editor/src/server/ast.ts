import { parse } from "@babel/parser";
import type { File, Node } from "@babel/types";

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
