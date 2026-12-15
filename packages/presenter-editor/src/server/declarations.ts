import type { Statement, VariableDeclaration } from "@babel/types";

import { Located, Node, walk, withoutTypes } from "./ast";
import { PRESENTER } from "./presenterApi";
import { findScope, FunctionNode, getDeclaration, isFunction } from "./scopes";
import { getCalleeName, SourceModule } from "./SourceModules";

/** Returns the variable that an item in a list is, or that it's part of. */
export function getRootIdentifier(
  node: Node,
): Located<Extract<Node, { type: "Identifier" }>> | null {
  const expression = withoutTypes(node.type === "SpreadElement" ? node.argument : node);
  return expression.type === "Identifier"
    ? expression
    : expression.type === "MemberExpression"
      ? getRootIdentifier(expression.object)
      : null;
}

export interface Declaration {
  readonly statement: Located;
  readonly declaration: Located<VariableDeclaration>;
  readonly declarator: Located<VariableDeclaration["declarations"][number]>;
}

/**
 * Finds the `const` that a name means somewhere in a file, like where a variable is used, if it's
 * defined in that file. Something else with the same name, like a parameter, could be what the name
 * means there instead.
 */
export function findDeclaration(
  module: SourceModule,
  from: Located,
  name = (from as { name?: string }).name ?? "",
): Declaration | null {
  const scope = findScope(module, from, name);
  return scope === null ? null : findDeclarationIn(scope, name);
}

/** Finds a `const` that's defined at the top level of a file. */
export function findTopLevelDeclaration(module: SourceModule, name: string): Declaration | null {
  return findDeclarationIn(module.ast.program, name);
}

/** Finds the `const` in a block or a whole file that defines a name. */
function findDeclarationIn(scope: Node, name: string): Declaration | null {
  if (scope.type !== "Program" && scope.type !== "BlockStatement") {
    return null;
  }
  for (const statement of scope.body as Located[]) {
    const declaration = (
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement
    ) as Located | null | undefined;
    if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") {
      continue;
    }
    const declarator = declaration.declarations.find(
      ({ id, init }) => id.type === "Identifier" && id.name === name && init,
    );
    if (declarator !== undefined) {
      return { statement, declaration, declarator: declarator as Declaration["declarator"] };
    }
  }
  return null;
}

/**
 * Finds the function that a name means somewhere in a file, if it's defined in that file, either as
 * a function or as a `const` that's a function.
 */
export function findLocalFunction(
  module: SourceModule,
  from: Located,
  name: string,
): FunctionNode | null {
  const scope = findScope(module, from, name);
  if (scope === null) {
    return null;
  }
  const constant = findDeclarationIn(scope, name)?.declarator.init;
  if (constant) {
    const value = withoutTypes(constant);
    return isFunction(value) ? value : null;
  }
  const body = (scope as { body?: unknown }).body;
  for (const statement of Array.isArray(body) ? (body as Node[]) : []) {
    const declaration = getDeclaration(statement as Statement);
    if (declaration?.type === "FunctionDeclaration" && declaration.id?.name === name) {
      return declaration as FunctionNode;
    }
  }
  return null;
}

/** Returns the objects in groups that some code makes, like `left` in `Group([left, right])`. */
export function findGroupChildren(node: Located): Located[] {
  const children: Located[] = [];
  walk(node, (child) => {
    if (child.type === "CallExpression" && getCalleeName(child.callee) === PRESENTER.group) {
      const [objects] = child.arguments;
      if (objects?.type === "ArrayExpression") {
        for (const element of objects.elements as Located[]) {
          if (
            element !== null &&
            getRootIdentifier(element) !== null &&
            element.type !== "SpreadElement"
          ) {
            children.push(element);
          }
        }
      }
    }
    // Functions make their own objects
    return !child.type.includes("Function");
  });
  return children;
}
