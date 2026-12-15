import type {
  Expression as ExpressionNode,
  Function as FunctionNode,
  Statement,
  VariableDeclaration,
} from "@babel/types";

import { getChildNodes, Located, Node, walk, withoutTypes } from "./ast";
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
  return binding.type === "constant" && binding.accesses.length === 0 && isFunction(binding.node)
    ? binding.node
    : null;
}

/** Returns the name of the declaration at the top level of a module that contains a node. */
export function getOwnerName(module: SourceModule, { end, start }: Located): string | null {
  const statement = (module.ast.program.body as Located<Statement>[]).find(
    (candidate) => candidate.start <= start && candidate.end >= end,
  );
  return statement === undefined ? null : (getDeclaredNames(statement)[0] ?? null);
}

/** Returns the names of the values that a statement declares, including destructured ones. */
export function getDeclaredNames(statement: Statement): string[] {
  if (statement.type === "ImportDeclaration") {
    return statement.specifiers.map(({ local }) => local.name);
  }
  const declaration = getDeclaration(statement);
  if (declaration?.type === "FunctionDeclaration" || declaration?.type === "ClassDeclaration") {
    return declaration.id ? [declaration.id.name] : [];
  }
  return declaration?.type === "VariableDeclaration"
    ? declaration.declarations.flatMap(({ id }) => getPatternNames(id))
    : [];
}

/** Returns the names that a pattern like `{ x, y: [a, b] }` declares. */
function getPatternNames(pattern: Node): string[] {
  switch (pattern.type) {
    case "Identifier":
      return [pattern.name];
    case "AssignmentPattern":
      return getPatternNames(pattern.left);
    case "RestElement":
      return getPatternNames(pattern.argument);
    case "ArrayPattern":
      return pattern.elements.flatMap((element) => (element ? getPatternNames(element) : []));
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        getPatternNames(property.type === "RestElement" ? property : property.value),
      );
    default:
      return [];
  }
}

/**
 * Returns the innermost scope that declares a name, as seen from somewhere in a module, like the
 * function that has it as a parameter. Returns null if nothing in the module declares it.
 */
export function findScope(module: SourceModule, from: Located, name: string): Node | null {
  return getAncestors(module, from).findLast((scope) => declaresInScope(scope, name)) ?? null;
}

/** Whether a block, function, or loop declares a name of its own. */
export function declaresInScope(scope: Node, name: string): boolean {
  if (isFunction(scope)) {
    return scope.params.some((param) => getPatternNames(param).includes(name));
  }
  switch (scope.type) {
    case "Program":
    case "BlockStatement":
      return scope.body.some((statement) => getDeclaredNames(statement).includes(name));
    case "ForStatement":
      return scope.init?.type === "VariableDeclaration" && declares(scope.init, name);
    case "ForOfStatement":
    case "ForInStatement":
      return scope.left.type === "VariableDeclaration" && declares(scope.left, name);
    case "CatchClause":
      return scope.param ? getPatternNames(scope.param).includes(name) : false;
    default:
      return false;
  }
}

/** Returns the nodes that contain a node, starting with the whole program. */
export function getAncestors(module: SourceModule, { end, start }: Located): Node[] {
  const ancestors: Node[] = [];
  let current: Node | undefined = module.ast.program;
  while (current !== undefined) {
    ancestors.push(current);
    current = (getChildNodes(current) as Located[]).find(
      (child) => child.start <= start && child.end >= end,
    );
  }
  return ancestors;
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
  const { body } = program;
  const findLocal = (localName: string): Binding => {
    const binding = findInScope(modules, module, program, localName) ?? UNKNOWN;
    return binding.type === "constant" ? { ...binding, isExported: true } : binding;
  };

  for (const statement of body) {
    if (statement.type === "ExportDefaultDeclaration" && name === "default") {
      const { declaration } = statement;
      if (declaration.type === "Identifier") {
        return findLocal(declaration.name);
      }
      return isFunction(declaration) ? { type: "function", fn: declaration } : UNKNOWN;
    }
    if (statement.type === "ExportNamedDeclaration") {
      if (
        statement.declaration &&
        findInStatement(modules, module, program, statement, name) !== null
      ) {
        return findLocal(name);
      }
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ExportSpecifier" && getName(specifier.exported) === name) {
          if (!statement.source) {
            return findLocal(specifier.local.name);
          }
          const source = modules.getImport(module, statement.source.value);
          return source && findExport(modules, source, specifier.local.name, visited);
        }
      }
    }
  }

  for (const statement of body) {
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
    const isKey =
      (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) ||
      (parent?.type === "ObjectProperty" && parent.key === node && !parent.computed);
    if (node.type === "Identifier" && node.name === name && !isKey) {
      count++;
    }
  });
  return count;
}

function declares({ declarations }: VariableDeclaration, name: string): boolean {
  return declarations.some(({ id }) => findInPattern(id, name) !== null);
}

function getDeclaration(statement: Statement): Statement | ExpressionNode | null | undefined {
  return statement.type === "ExportNamedDeclaration" ||
    statement.type === "ExportDefaultDeclaration"
    ? (statement.declaration as Statement | null | undefined)
    : statement;
}

/** Returns the name of a property, import, or export. */
export function getName(node: Node): string | null {
  return node.type === "Identifier" ? node.name : node.type === "StringLiteral" ? node.value : null;
}

function isFunction(node: Node): node is Located<FunctionNode> {
  return [
    "FunctionDeclaration",
    "FunctionExpression",
    "ArrowFunctionExpression",
    "ObjectMethod",
    "ClassMethod",
    "ClassPrivateMethod",
  ].includes(node.type);
}
