import type {
  CallExpression,
  Identifier,
  ImportDeclaration,
  ObjectExpression,
  ObjectProperty,
  VariableDeclarator,
} from "@babel/types";
import type MagicString from "magic-string";

import { getVariables, isReference, isTypeName, Located, Node, walk, withoutTypes } from "./ast";
import { getName } from "./bindings";
import { findDeclaration, findLocalFunction, getRootIdentifier } from "./declarations";
import { EditorError } from "./EditorError";
import { removeFromList, removeStatement, removeWithLine } from "./listEdits";
import { SLIDE_LISTS } from "./presenterApi";
import { findReferences, findScope, getAncestors } from "./scopes";
import { SourceModule } from "./SourceModules";

/**
 * Cleans up after code is removed. If objects aren't used for anything else, this removes their
 * animations, their definitions, and anything that was only there for those.
 */
export function removeUnused(
  output: MagicString,
  module: SourceModule,
  removedItems: Located[],
  { areObjects }: { areObjects: boolean },
): void {
  const removed: Located[] = [...removedItems];
  const isRemoved = ({ end, start }: Located) =>
    removed.some((node) => node.start <= start && node.end >= end);

  const animated = areObjects
    ? removedItems.flatMap((item) => findAnimationUses(module, item, isRemoved))
    : [];
  // All at once, since a build only goes away if none of its animations are left
  removed.push(...removeAnimations(output, module, [...new Set(animated)]));

  // Each definition that's removed could leave others without anything that uses them
  const removedDeclarations = new Set<Node>();
  for (let index = 0; index < removed.length; index++) {
    // Each variable only needs to be checked once for each removed node that uses it
    const checked = new Set<string>();
    for (const variable of getVariables(removed[index]!)) {
      const scope = findScope(module, variable, variable.name) as Located | null;
      const key = `${variable.name}@${scope?.start}`;
      if (scope === null || checked.has(key)) {
        continue;
      }
      checked.add(key);
      // Imports are left to `removeImports`, which checks all of them at once
      const declaration = findDeclaration(module, variable);
      if (declaration === null || removedDeclarations.has(declaration.statement)) {
        continue;
      }
      if (findReferences(module, variable).some((node) => !isRemoved(node))) {
        continue;
      }
      const { declaration: list, statement } = declaration;
      const isOnly = list.declarations.length === 1 && statement === (list as Located);
      if (isOnly && !isRemoved(statement)) {
        removeStatement(output, module.code, statement);
        removed.push(statement);
        removedDeclarations.add(statement);
      }
    }
  }
  removeImports(output, module, removed);
}

/**
 * Finds where a removed object is animated. If it's still on another slide, only the animations of
 * the slide that it was removed from are, since the other slide still needs its own.
 */
function findAnimationUses(
  module: SourceModule,
  item: Located,
  isRemoved: (node: Located) => boolean,
): Located[] {
  const root = getRootIdentifier(item);
  // Objects that are imported count too, since their animations are still in this file
  if (root === null || findScope(module, root, root.name) === null) {
    return [];
  }
  // Only uses of the same part of the object count, like `chart.legend` for `chart.legend`
  const path = module.code.slice(
    root.end,
    withoutTypes(item.type === "SpreadElement" ? item.argument : item).end,
  );
  const references = findReferences(module, root)
    .filter((node) => !isRemoved(node))
    .flatMap((node) => {
      const use = getPathEnd(module, node, path);
      return use === null ? [] : [use];
    });
  const isShown = (node: Located) => isInProperty(module, node, SLIDE_LISTS.objects);
  // Being in a constant that's shown counts too, like a group on another slide
  const isStillShown = references.some((node) => {
    if (isShown(node)) {
      return true;
    }
    const declarator = getAncestors(module, node).findLast(
      (ancestor) => ancestor.type === "VariableDeclarator",
    ) as Located<VariableDeclarator> | undefined;
    return (
      declarator?.id.type === "Identifier" &&
      findReferences(module, declarator.id as Located<Identifier>).some(
        (other) => !isRemoved(other) && isShown(other),
      )
    );
  });
  if (!isStillShown) {
    return references;
  }
  const ownAnimations = findOwnAnimations(module, item);
  return ownAnimations === null
    ? []
    : references.filter(
        (node) => node.start >= ownAnimations.start && node.end <= ownAnimations.end,
      );
}

/** Returns where a use of a variable continues with a path, like `.legend`, or null if it doesn't. */
function getPathEnd(module: SourceModule, node: Located, path: string): Located | null {
  if (path === "") {
    return node;
  }
  const ancestors = getAncestors(module, node) as Located[];
  return (
    ancestors.find(
      (ancestor) =>
        ancestor.start === node.start && module.code.slice(node.end, ancestor.end) === path,
    ) ?? null
  );
}

/** Finds the animations of the slide that an item in a list of objects is on. */
function findOwnAnimations(module: SourceModule, item: Located): Located | null {
  const props = (getAncestors(module, item) as Located[]).findLast(
    (node) =>
      node.type === "ObjectExpression" &&
      node.properties.some(
        (property) =>
          property.type === "ObjectProperty" && getName(property.key) === SLIDE_LISTS.objects,
      ),
  ) as Located<ObjectExpression> | undefined;
  const property = props?.properties.find(
    (other): other is ObjectProperty =>
      other.type === "ObjectProperty" && getName(other.key) === SLIDE_LISTS.animations,
  );
  return property === undefined ? null : resolveList(module, property.value as Located);
}

/** Returns a list, or the list that a constant has. */
function resolveList(module: SourceModule, node: Located): Located {
  const value = withoutTypes(node);
  return value.type === "Identifier"
    ? (withoutTypes(findDeclaration(module, value)?.declarator.init ?? value) as Located)
    : value;
}

/** Returns the lists that are given to slides as their animations. */
function findAnimationLists(module: SourceModule): Located[] {
  const lists: Located[] = [];
  walk(module.ast.program, (node) => {
    if (node.type === "ObjectProperty" && getName(node.key) === SLIDE_LISTS.animations) {
      lists.push(resolveList(module, node.value as Located));
    }
  });
  return lists;
}

/** Removes the animations of an object, given where it's used. Returns what was removed. */
export function removeAnimations(
  output: MagicString,
  module: SourceModule,
  references: Located[],
): Located[] {
  const removedByList = new Map<Located, Set<Located>>();
  const add = (list: Located, item: Located) =>
    removedByList.set(list, (removedByList.get(list) ?? new Set()).add(item));
  const animationLists = findAnimationLists(module);
  const findStart = (ancestors: Located[]) =>
    ancestors.findIndex((node) => animationLists.includes(node));
  for (const reference of references) {
    const ancestors = getAncestors(module, reference) as Located[];
    const start = findStart(ancestors);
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
    // A helper that animates other objects too, like `appear(a, b)`, only loses this one
    const call = ancestors.findLast(
      (node, index) => index > listIndex && node.type === "CallExpression",
    ) as Located<CallExpression> | undefined;
    const args = call?.arguments as Located[] | undefined;
    const argument = args?.find((arg) => arg.start <= reference.start && arg.end >= reference.end);
    const hasOthers =
      args !== undefined &&
      args.length > 1 &&
      argument !== undefined &&
      getRootIdentifier(argument)?.start === reference.start &&
      args.some((arg) => arg !== argument && isOnSlide(module, arg));
    if (hasOthers && call !== undefined) {
      // Leaving out an argument only works if the helper takes any number of them
      if (!takesRest(module, call, args.indexOf(argument))) {
        throw new EditorError(
          `This is also animated by “${module.code.slice(call.start, call.end)}”, which animates other objects too. Remove it from there in the code first.`,
        );
      }
      add(call, argument);
    } else if (listIndex >= start && list !== undefined && item !== undefined) {
      add(list, item);
    }
  }

  // A build that doesn't have any animations left shouldn't stay as an empty build
  const getItems = (list: Node) =>
    ((list as { elements?: Located[] }).elements ??
      (list as { arguments: Located[] }).arguments) as Located[];
  for (const [list, items] of [...removedByList].sort(([a], [b]) => b.start - a.start)) {
    const ancestors = getAncestors(module, list) as Located[];
    const parentIndex = ancestors.findLastIndex(
      (node) => node.type === "ArrayExpression" && node !== list,
    );
    const start = findStart(ancestors);
    if (
      list.type === "ArrayExpression" &&
      items.size === getItems(list).length &&
      parentIndex >= start &&
      start !== -1
    ) {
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
  const isRemoved = ({ end, start }: Located) =>
    removed.some((node) => node.start <= start && node.end >= end);
  const names = new Set<string>();
  const usedNames = new Set<string>();
  // Types count too, since an import can be used only as a type
  const addNames = (root: Node, found: Set<string>, isSkipped: (node: Node) => boolean) =>
    walk(root, (node, parent) => {
      if (isSkipped(node)) {
        return false;
      }
      if (isReference(node, parent) || isTypeName(node, parent)) {
        found.add((node as { name: string }).name);
      } else if (node.type === "JSXIdentifier") {
        found.add(node.name);
      }
      return true;
    });
  for (const node of removed) {
    addNames(node, names, () => false);
  }
  for (const statement of module.ast.program.body) {
    if (statement.type !== "ImportDeclaration") {
      addNames(statement, usedNames, (node) => isRemoved(node as Located));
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

/** Whether an argument of a function, like `b` in `appear(a, b)`, is part of a list of them. */
function takesRest(module: SourceModule, call: Located<CallExpression>, index: number): boolean {
  const { callee } = call;
  if (callee.type !== "Identifier") {
    return false;
  }
  const fn = findLocalFunction(module, callee as Located, callee.name);
  if (fn === null) {
    return false;
  }
  const params = fn.params as Node[];
  const restIndex = params.findIndex(({ type }) => type === "RestElement");
  return restIndex !== -1 && index >= restIndex;
}

/** Whether code is an object that's on a slide, like `b` in `appear(a, b)`. */
function isOnSlide(module: SourceModule, node: Located): boolean {
  const root = getRootIdentifier(node);
  return (
    root !== null &&
    findReferences(module, root).some((reference) =>
      isInProperty(module, reference, SLIDE_LISTS.objects),
    )
  );
}

function isInProperty(module: SourceModule, node: Located, name: string): boolean {
  return getAncestors(module, node).some(
    (ancestor) => ancestor.type === "ObjectProperty" && getName(ancestor.key) === name,
  );
}
