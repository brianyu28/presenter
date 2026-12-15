import type {
  Expression as ExpressionNode,
  File,
  Function as FunctionNode,
  Statement,
  VariableDeclaration,
} from "@babel/types";

import {
  getChildNodes,
  isReexport,
  isReference,
  isTypeName,
  Located,
  Node,
  Variable,
  walk,
} from "./ast";
import { SourceModule } from "./SourceModules";

export type { FunctionNode };

/**
 * What's known about a module's code, worked out the first time that it's needed. A module's code
 * never changes once it's loaded, so this never has to be worked out again.
 */
interface ModuleIndex {
  /** The node that each node is directly inside of */
  readonly parents: Map<Node, Node>;
  /** Everywhere that each name is used as a variable */
  readonly variables: Map<string, Variable[]>;
  /** Names that are used for types, which can't be used for new variables either */
  readonly typeNames: Set<string>;
  /** The scope that each variable is declared in, once it's been found */
  readonly scopes: Map<Node, Node | null>;
}

const indexes = new WeakMap<File, ModuleIndex>();
/** Whether each scope declares each name, once it's been checked */
const declaredNames = new WeakMap<Node, Map<string, boolean>>();

function getIndex(module: SourceModule): ModuleIndex {
  let index = indexes.get(module.ast);
  if (index === undefined) {
    const parents = new Map<Node, Node>();
    const variables = new Map<string, Variable[]>();
    const typeNames = new Set<string>();
    walk(module.ast.program, (node, parent) => {
      if (parent !== null) {
        parents.set(node, parent);
      }
      if (isReference(node, parent)) {
        const variable = node as Variable;
        const others = variables.get(variable.name);
        if (others === undefined) {
          variables.set(variable.name, [variable]);
        } else {
          others.push(variable);
        }
      } else if (isTypeName(node, parent)) {
        typeNames.add((node as Variable).name);
      }
      // What's exported from another file, like `export { x } from "./x"`, isn't a variable here
      return !isReexport(node);
    });
    index = { parents, variables, typeNames, scopes: new Map() };
    indexes.set(module.ast, index);
  }
  return index;
}

/** Returns the nodes that contain a node, starting with the whole program. */
export function getAncestors(module: SourceModule, node: Located): Node[] {
  const { parents } = getIndex(module);
  const { program } = module.ast;
  // A node from the module's own code knows what it's in
  if (parents.has(node) || node === program) {
    const ancestors: Node[] = [];
    for (let current: Node | undefined = node; current !== undefined;) {
      ancestors.push(current);
      current = parents.get(current);
    }
    return ancestors.reverse();
  }
  // Anything else is found by where it is
  const ancestors: Node[] = [program];
  const { end, start } = node;
  for (let current: Node | undefined = program; current !== undefined;) {
    current = (getChildNodes(current) as Located[]).find(
      (child) => child.start <= start && child.end >= end,
    );
    if (current !== undefined) {
      ancestors.push(current);
    }
  }
  return ancestors;
}

/**
 * Returns the innermost scope that declares a name, as seen from somewhere in a module, like the
 * function that has it as a parameter. Returns null if nothing in the module declares it.
 */
export function findScope(module: SourceModule, from: Located, name: string): Node | null {
  const { scopes } = getIndex(module);
  const isVariable = from.type === "Identifier" && (from as Variable).name === name;
  if (isVariable && scopes.has(from)) {
    return scopes.get(from)!;
  }
  const scope =
    getAncestors(module, from).findLast((ancestor) => declaresInScope(ancestor, name)) ?? null;
  if (isVariable) {
    scopes.set(from, scope);
  }
  return scope;
}

/**
 * Returns everywhere that a variable is used, other than where it's defined, leaving out other
 * variables that have the same name somewhere else.
 */
export function findReferences(
  module: SourceModule,
  variable: Variable,
  except: Located | null = null,
): Located[] {
  const { parents, variables } = getIndex(module);
  const scope = findScope(module, variable, variable.name);
  return (variables.get(variable.name) ?? []).filter((other) => {
    const parent = parents.get(other);
    const isDefinition = parent?.type === "VariableDeclarator" && parent.id === other;
    return (
      !isDefinition &&
      other.start !== except?.start &&
      findScope(module, other, other.name) === scope
    );
  });
}

/** Returns everywhere that a name is used for a variable in a module, in any scope. */
export function getVariablesNamed(module: SourceModule, name: string): Variable[] {
  return getIndex(module).variables.get(name) ?? [];
}

/** Returns the node that a node from a module's own code is directly inside of. */
export function getParent(module: SourceModule, node: Node): Node | null {
  return getIndex(module).parents.get(node) ?? null;
}

/** Returns every name that's used for a variable somewhere in a module. */
export function getVariableNames(module: SourceModule): Set<string> {
  const { typeNames, variables } = getIndex(module);
  return new Set([...variables.keys(), ...typeNames]);
}

/** Whether a block, function, or loop declares a name of its own. */
export function declaresInScope(scope: Node, name: string): boolean {
  let names = declaredNames.get(scope);
  if (names === undefined) {
    names = new Map();
    declaredNames.set(scope, names);
  }
  let isDeclared = names.get(name);
  if (isDeclared === undefined) {
    isDeclared = getScopeNames(scope).includes(name);
    names.set(name, isDeclared);
  }
  return isDeclared;
}

/** Returns the names that a scope declares, like a function's parameters. */
function getScopeNames(scope: Node): string[] {
  if (isFunction(scope)) {
    return scope.params.flatMap(getPatternNames);
  }
  switch (scope.type) {
    case "Program":
    case "BlockStatement":
      return scope.body.flatMap(getDeclaredNames);
    case "ForStatement":
      return scope.init?.type === "VariableDeclaration" ? getDeclarationNames(scope.init) : [];
    case "ForOfStatement":
    case "ForInStatement":
      return scope.left.type === "VariableDeclaration" ? getDeclarationNames(scope.left) : [];
    case "CatchClause":
      return scope.param ? getPatternNames(scope.param) : [];
    default:
      return [];
  }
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
  return declaration?.type === "VariableDeclaration" ? getDeclarationNames(declaration) : [];
}

function getDeclarationNames({ declarations }: VariableDeclaration): string[] {
  return declarations.flatMap(({ id }) => getPatternNames(id));
}

/** Returns the names that a pattern like `{ x, y: [a, b] }` declares. */
export function getPatternNames(pattern: Node): string[] {
  switch (pattern.type) {
    case "Identifier":
      return [pattern.name];
    case "AssignmentPattern":
      return getPatternNames(pattern.left);
    case "RestElement":
      return getPatternNames(pattern.argument);
    case "TSParameterProperty":
      return getPatternNames(pattern.parameter);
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

/** Returns what a statement declares, which is inside it if it's exported. */
export function getDeclaration(
  statement: Statement,
): Statement | ExpressionNode | null | undefined {
  return statement.type === "ExportNamedDeclaration" ||
    statement.type === "ExportDefaultDeclaration"
    ? (statement.declaration as Statement | null | undefined)
    : statement;
}

export function isFunction(node: Node): node is Located<FunctionNode> {
  return [
    "FunctionDeclaration",
    "FunctionExpression",
    "ArrowFunctionExpression",
    "ObjectMethod",
    "ClassMethod",
    "ClassPrivateMethod",
  ].includes(node.type);
}
