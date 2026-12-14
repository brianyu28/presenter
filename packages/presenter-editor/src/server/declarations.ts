import type { VariableDeclaration } from "@babel/types";

import { Located, Node, withoutTypes } from "./ast";
import { getAncestors } from "./bindings";
import { SourceModule } from "./SourceModules";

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
  const scopes = getAncestors(module, variable).reverse();
  for (const scope of scopes) {
    if (scope.type !== "Program" && scope.type !== "BlockStatement") {
      continue;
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
  }
  return null;
}
