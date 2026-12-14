import type { ImportDeclaration } from "@babel/types";
import type MagicString from "magic-string";

import { getChildNodes, Located, Node, walk } from "./ast";
import { getAncestors, getName } from "./bindings";
import { removeFromList, removeWithLine } from "./codeEdits";
import { findDeclaration, getRootIdentifier } from "./declarations";
import { SourceModule } from "./SourceModules";

/**
 * Cleans up after code is removed. If an object isn't used for anything else, this removes its
 * animations, its definition, and anything that was only there for those.
 */
export function removeUnused(
  output: MagicString,
  module: SourceModule,
  removedItem: Located,
  { isObject }: { isObject: boolean },
): void {
  const removed: Located[] = [removedItem];
  const isRemoved = ({ end, start }: Located) =>
    removed.some((node) => node.start <= start && node.end >= end);
  const root = isObject ? getRootIdentifier(removedItem) : null;

  if (root !== null && findDeclaration(module, root) !== null) {
    const references = findReferences(module, root).filter((node) => !isRemoved(node));
    // Other code could need the object for something else, like where to put another one
    const isOnSlide = references.some((node) => isInProperty(module, node, "objects"));
    if (!isOnSlide) {
      removed.push(...removeAnimations(output, module, references));
    }
  }

  // Each definition that's removed could leave others without anything that uses them
  for (let index = 0; index < removed.length; index++) {
    for (const variable of getVariables(removed[index]!)) {
      if (findReferences(module, variable).some((node) => !isRemoved(node))) {
        continue;
      }
      const declaration = findDeclaration(module, variable);
      if (declaration !== null) {
        const { declaration: list, statement } = declaration;
        const isOnly = list.declarations.length === 1 && statement === (list as Located);
        if (isOnly && !isRemoved(statement)) {
          removeWithLine(output, module.code, statement.start, statement.end);
          removed.push(statement);
        }
      }
    }
  }
  removeImports(output, module, removed);
}

/** Removes the animations of an object, given where it's used. Returns what was removed. */
export function removeAnimations(
  output: MagicString,
  module: SourceModule,
  references: Located[],
): Located[] {
  const removedByList = new Map<Located, Set<Located>>();
  for (const reference of references) {
    const ancestors = getAncestors(module, reference) as Located[];
    const start = ancestors.findIndex(
      (node) => node.type === "ObjectProperty" && getName(node.key) === "animations",
    );
    // An object's position could be used in another object's animation, which should stay
    const isPlain = ancestors
      .slice(start + 1)
      .every(({ type }) => type !== "ObjectExpression" && !type.includes("Function"));
    if (start === -1 || !isPlain) {
      continue;
    }
    const listIndex = ancestors.findLastIndex(({ type }) => type === "ArrayExpression");
    const list = ancestors[listIndex];
    const item = ancestors[listIndex + 1];
    if (listIndex > start && list !== undefined && item !== undefined) {
      removedByList.set(list, (removedByList.get(list) ?? new Set()).add(item));
    }
  }

  // A build that doesn't have any animations left shouldn't stay as an empty build
  const getItems = (list: Node) => (list as { elements: Located[] }).elements;
  for (const [list, items] of [...removedByList].sort(([a], [b]) => b.start - a.start)) {
    const ancestors = getAncestors(module, list) as Located[];
    const parentIndex = ancestors.findLastIndex(
      (node) => node.type === "ArrayExpression" && node !== list,
    );
    const start = ancestors.findIndex(
      (node) => node.type === "ObjectProperty" && getName(node.key) === "animations",
    );
    if (items.size === getItems(list).length && parentIndex > start) {
      const parent = ancestors[parentIndex]!;
      removedByList.delete(list);
      removedByList.set(
        parent,
        (removedByList.get(parent) ?? new Set()).add(ancestors[parentIndex + 1]!),
      );
    }
  }
  for (const [list, items] of removedByList) {
    const isInside = [...removedByList].some(([other, otherItems]) =>
      [...otherItems].some(
        (item) => other !== list && item.start <= list.start && item.end >= list.end,
      ),
    );
    if (!isInside) {
      removeFromList(output, module.code, getItems(list), [...items]);
    }
  }
  return [...removedByList.values()].flatMap((items) => [...items]);
}

export function removeImports(output: MagicString, module: SourceModule, removed: Located[]): void {
  const names = new Set(removed.flatMap((node) => getVariables(node).map(({ name }) => name)));
  const isRemoved = ({ end, start }: Located) =>
    removed.some((node) => node.start <= start && node.end >= end);
  const usedNames = new Set<string>();
  for (const statement of module.ast.program.body) {
    if (statement.type !== "ImportDeclaration") {
      walk(statement, (node) => {
        if (isRemoved(node as Located)) {
          return false;
        }
        if (node.type === "Identifier" || node.type === "JSXIdentifier") {
          usedNames.add(node.name);
        }
        return true;
      });
    }
  }

  for (const statement of module.ast.program.body as Located<ImportDeclaration>[]) {
    if (statement.type !== "ImportDeclaration") {
      continue;
    }
    const specifiers = statement.specifiers as Located<ImportDeclaration["specifiers"][number]>[];
    const unused = specifiers.filter(
      ({ local }) => names.has(local.name) && !usedNames.has(local.name),
    );
    if (unused.length > 0 && unused.length === specifiers.length) {
      removeWithLine(output, module.code, statement.start, statement.end);
    } else if (unused.every(({ type }) => type === "ImportSpecifier")) {
      const named = specifiers.filter(({ type }) => type === "ImportSpecifier");
      if (unused.length < named.length) {
        removeFromList(output, module.code, named, unused);
      }
    }
  }
}

type Variable = Located<Extract<Node, { type: "Identifier" }>>;

/** Returns the uses of variables in some code, not including the names of properties. */
function getVariables(root: Node): Variable[] {
  const variables: Variable[] = [];
  const visit = (node: Node, parent: Node | null) => {
    const isKey =
      (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) ||
      (parent?.type === "ObjectProperty" &&
        parent.key === node &&
        !parent.computed &&
        !parent.shorthand);
    if (node.type === "Identifier" && !isKey) {
      variables.push(node as Variable);
    }
    getChildNodes(node).forEach((child) => visit(child, node));
  };
  visit(root, null);
  return variables;
}

/** Returns everywhere that a variable could be used, other than where it's defined. */
export function findReferences(module: SourceModule, variable: Variable): Located[] {
  const definition = findDeclaration(module, variable)?.declarator.id as Located | undefined;
  return getVariables(module.ast.program).filter(
    ({ name, start }) => name === variable.name && start !== definition?.start,
  );
}

function isInProperty(module: SourceModule, node: Located, name: string): boolean {
  return getAncestors(module, node).some(
    (ancestor) => ancestor.type === "ObjectProperty" && getName(ancestor.key) === name,
  );
}
