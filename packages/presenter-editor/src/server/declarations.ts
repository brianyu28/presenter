import type { VariableDeclaration } from "@babel/types";

import { Located, Node, walk, withoutTypes } from "./ast";
import { findScope } from "./bindings";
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

/** Finds the `const` that a variable comes from, if it's in the same file. */
export function findDeclaration(module: SourceModule, variable: Located): Declaration | null {
  const { name } = variable as unknown as { name: string };
  // Something else with the same name, like a parameter, could be what the name means here
  const scope = findScope(module, variable, name);
  if (scope?.type === "Program" || scope?.type === "BlockStatement") {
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
  }
  return null;
}

/** Returns the objects in groups that some code makes, like `left` in `Group([left, right])`. */
export function findGroupChildren(node: Located): Located[] {
  const children: Located[] = [];
  walk(node, (child) => {
    if (child.type === "CallExpression" && getCalleeName(child.callee) === "Group") {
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
