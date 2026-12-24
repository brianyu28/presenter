import type { Function as FunctionNode, Statement, VariableDeclaration } from "@babel/types";

import { isReference, Located, Node, walk, withoutTypes } from "./ast";
import { getAncestors, getDeclaration, getDeclaredNames, isFunction } from "./scopes";
import { SourceModule, SourceModules } from "./SourceModules";

export type { FunctionNode };

/** A step in getting a variable's value out of a larger one, as in `const { x = 100 } = props`. */
export type Access =
  | { readonly type: "key"; readonly key: string }
  | { readonly type: "default"; readonly node: Located }
  /** The rest of an object, without some of its properties */
  | { readonly type: "omit"; readonly keys: string[] };

/** What a name refers to. */
export type Binding =
  | {
      readonly type: "parameter";
      readonly fn: FunctionNode;
      readonly index: number;
      readonly accesses: Access[];
      readonly useCount: number;
    }
  | {
      readonly type: "constant";
      readonly module: SourceModule;
      readonly name: string;
      readonly node: Located;
      readonly accesses: Access[];
      readonly isExported: boolean;
      readonly useCount: number;
    }
  | { readonly type: "function"; readonly fn: FunctionNode }
  | { readonly type: "unknown" };

const UNKNOWN: Binding = { type: "unknown" };

/** Finds what a name refers to from somewhere in a module, following imports to other modules. */
export function findBinding(
  modules: SourceModules,
  module: SourceModule,
  from: Located,
  name: string,
): Binding {
  for (const scope of getAncestors(module, from).reverse()) {
    const binding = findInScope(modules, module, scope, name);
    if (binding !== null) {
      return binding;
    }
  }
  return UNKNOWN;
}

/** Returns the function that a call runs, if it's called by name and its code is known. */
export function findFunction(
  modules: SourceModules,
  module: SourceModule,
  callee: Located,
): FunctionNode | null {
  if (callee.type !== "Identifier") {
    return null;
  }
  const binding = findBinding(modules, module, callee, callee.name);
  if (binding.type === "function") {
    return binding.fn;
  }
  if (binding.type !== "constant" || binding.accesses.length > 0) {
    return null;
  }
  if (isFunction(binding.node)) {
    return binding.node;
  }
  // A function with others attached to it, like `Object.assign(createObject, { foo, bar })`, is
  // still that function when it's called
  const assigned = getAssignedFunction(binding.node);
  return assigned === null
    ? null
    : isFunction(assigned)
      ? assigned
      : findFunction(modules, binding.module, assigned);
}

/** Returns the function in `Object.assign(fn, …)`, which is what calling the result calls. */
function getAssignedFunction(node: Located): Located | null {
  const value = withoutTypes(node);
  if (value.type !== "CallExpression" || value.callee.type !== "MemberExpression") {
    return null;
  }
  const { object, property } = value.callee;
  const [target] = value.arguments;
  return object.type === "Identifier" &&
    object.name === "Object" &&
    getName(property) === "assign" &&
    target !== undefined &&
    target.type !== "SpreadElement" &&
    target.type !== "ArgumentPlaceholder"
    ? (withoutTypes(target as Located) as Located)
    : null;
}

/** Returns the name of the declaration at the top level of a module that contains a node. */
export function getOwnerName(module: SourceModule, { end, start }: Located): string | null {
  const statement = (module.ast.program.body as Located<Statement>[]).find(
    (candidate) => candidate.start <= start && candidate.end >= end,
  );
  return statement === undefined ? null : (getDeclaredNames(statement)[0] ?? null);
}

function findInScope(
  modules: SourceModules,
  module: SourceModule,
  scope: Node,
  name: string,
): Binding | null {
  if (isFunction(scope)) {
    for (const [index, param] of scope.params.entries()) {
      const accesses = findInPattern(param, name);
      if (accesses !== null) {
        const useCount = countNames(scope.body, name);
        return accesses === "unknown"
          ? UNKNOWN
          : { type: "parameter", fn: scope, index, accesses, useCount };
      }
    }
    return null;
  }

  switch (scope.type) {
    case "Program":
    case "BlockStatement":
      for (const statement of scope.body) {
        const binding = findInStatement(modules, module, scope, statement, name);
        if (binding !== null) {
          return binding;
        }
      }
      return null;
    case "ForStatement":
      return scope.init?.type === "VariableDeclaration" && declares(scope.init, name)
        ? UNKNOWN
        : null;
    case "ForOfStatement":
    case "ForInStatement":
      return scope.left.type === "VariableDeclaration" && declares(scope.left, name)
        ? UNKNOWN
        : null;
    default:
      return null;
  }
}

function findInStatement(
  modules: SourceModules,
  module: SourceModule,
  scope: Node,
  statement: Statement,
  name: string,
): Binding | null {
  if (statement.type === "ImportDeclaration") {
    for (const specifier of statement.specifiers) {
      if (specifier.local.name === name) {
        const importedName =
          specifier.type === "ImportDefaultSpecifier"
            ? "default"
            : specifier.type === "ImportSpecifier"
              ? getName(specifier.imported)
              : null;
        const importedModule = modules.getImport(module, statement.source.value);
        return importedModule === null || importedName === null
          ? UNKNOWN
          : (findExport(modules, importedModule, importedName) ?? UNKNOWN);
      }
    }
    return null;
  }

  const isExported =
    statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration";
  const declaration = getDeclaration(statement);
  if (declaration?.type === "FunctionDeclaration" && declaration.id?.name === name) {
    return { type: "function", fn: declaration };
  }
  if (declaration?.type === "ClassDeclaration" && declaration.id?.name === name) {
    return UNKNOWN;
  }
  if (declaration?.type !== "VariableDeclaration") {
    return null;
  }
  for (const { id, init } of declaration.declarations) {
    const accesses = findInPattern(id, name);
    if (accesses !== null) {
      const useCount = countNames(scope, name) - countNames(id, name);
      return accesses === "unknown" || declaration.kind !== "const" || !init
        ? UNKNOWN
        : {
            type: "constant",
            module,
            name,
            node: withoutTypes(init),
            accesses,
            isExported,
            useCount,
          };
    }
  }
  return null;
}

function findExport(
  modules: SourceModules,
  module: SourceModule,
  name: string,
  visited = new Set<SourceModule>(),
): Binding | null {
  if (visited.has(module)) {
    return null;
  }
  visited.add(module);

  const { program } = module.ast;
  for (const exported of getExports(module)) {
    if (exported.name !== name) {
      continue;
    }
    if (exported.source !== null) {
      const source = modules.getImport(module, exported.source);
      return source && findExport(modules, source, exported.localName!, visited);
    }
    if (exported.localName === null) {
      // Like `export default Slide(…)`, which is only used where it's imported
      const node = withoutTypes(exported.node as Located);
      return isFunction(node)
        ? { type: "function", fn: node }
        : { type: "constant", module, name, node, accesses: [], isExported: true, useCount: 1 };
    }
    const binding = findInScope(modules, module, program, exported.localName) ?? UNKNOWN;
    return binding.type === "constant" ? { ...binding, isExported: true } : binding;
  }

  for (const statement of program.body) {
    if (statement.type === "ExportAllDeclaration") {
      const source = modules.getImport(module, statement.source.value);
      const binding = source && findExport(modules, source, name, visited);
      if (binding !== null) {
        return binding;
      }
    }
  }
  return null;
}

/** Something that a module exports by name. */
interface Export {
  /** What other modules import it as */
  readonly name: string;
  /** What the module itself calls it, if it has a name in the module */
  readonly localName: string | null;
  /** What's exported, if it doesn't have a name in the module, like `export default () => …` */
  readonly node: Node | null;
  /** The module that it comes from, if it's exported from another one */
  readonly source: string | null;
}

/** Returns what a module exports by name, in order, other than what `export *` adds. */
export function getExports(module: SourceModule): Export[] {
  return module.ast.program.body.flatMap((statement): Export[] => {
    if (statement.type === "ExportDefaultDeclaration") {
      const { declaration } = statement;
      return declaration.type === "Identifier"
        ? [{ name: "default", localName: declaration.name, node: null, source: null }]
        : [{ name: "default", localName: null, node: declaration, source: null }];
    }
    if (statement.type !== "ExportNamedDeclaration") {
      return [];
    }
    const declared = getDeclaredNames(statement).map((localName): Export => ({
      name: localName,
      localName,
      node: null,
      source: null,
    }));
    const specified = statement.specifiers.flatMap((specifier): Export[] => {
      const exportedName = getName(specifier.exported);
      return specifier.type === "ExportSpecifier" && exportedName !== null
        ? [
            {
              name: exportedName,
              localName: specifier.local.name,
              node: null,
              source: statement.source?.value ?? null,
            },
          ]
        : [];
    });
    return [...declared, ...specified];
  });
}

/** Returns the name that a module exports one of its own values as, if it does. */
export function findExportName(module: SourceModule, localName: string): string | null {
  return (
    getExports(module).find(
      ({ localName: ownName, name, source }) => source === null && (ownName ?? name) === localName,
    )?.name ?? null
  );
}

/** Returns how to get a variable's value from what's being destructured, or null if it's not there. */
function findInPattern(pattern: Node, name: string): Access[] | "unknown" | null {
  switch (pattern.type) {
    case "Identifier":
      return pattern.name === name ? [] : null;
    case "AssignmentPattern": {
      const accesses = findInPattern(pattern.left, name);
      return Array.isArray(accesses)
        ? [{ type: "default", node: withoutTypes(pattern.right) }, ...accesses]
        : accesses;
    }
    case "ObjectPattern": {
      const keys: string[] = [];
      for (const property of pattern.properties) {
        if (property.type === "RestElement") {
          const accesses = findInPattern(property.argument, name);
          return accesses && [{ type: "omit", keys }];
        }
        const accesses = findInPattern(property.value, name);
        const key = property.computed ? null : getName(property.key);
        if (accesses !== null) {
          return accesses === "unknown" || key === null
            ? "unknown"
            : [{ type: "key", key }, ...accesses];
        }
        if (key !== null) {
          keys.push(key);
        }
      }
      return null;
    }
    case "ArrayPattern":
      return pattern.elements.some((element) => element && findInPattern(element, name) !== null)
        ? "unknown"
        : null;
    case "RestElement":
      return findInPattern(pattern.argument, name) === null ? null : "unknown";
    default:
      return null;
  }
}

/** Counts how many times a name is used as a variable. */
function countNames(scope: Node, name: string): number {
  let count = 0;
  walk(scope, (node, parent) => {
    if (isReference(node, parent) && (node as { name: string }).name === name) {
      count++;
    }
  });
  return count;
}

function declares({ declarations }: VariableDeclaration, name: string): boolean {
  return declarations.some(({ id }) => findInPattern(id, name) !== null);
}

/** Returns the name of a property, import, or export. */
export function getName(node: Node): string | null {
  return node.type === "Identifier" ? node.name : node.type === "StringLiteral" ? node.value : null;
}
