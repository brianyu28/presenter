import type { Identifier } from "@babel/types";
import type MagicString from "magic-string";

import { getRenamedCode, Located, Node, walk } from "./ast";
import { findDeclaration, getRootIdentifier } from "./declarations";
import { EditorError } from "./EditorError";
import { getUnusedName } from "./names";
import { findReferences, getParent, isFunction } from "./scopes";
import { SourceModule } from "./SourceModules";

export interface RenamableVariable {
  readonly variable: Located<Identifier>;
  readonly references: Located[];
}

/**
 * Finds the variable that a list's element is kept in, as long as renaming it can't change what
 * any other name means: it isn't exported, and nothing else in the file has the same name.
 */
export function findRenamableVariable(
  module: SourceModule,
  element: Located,
): RenamableVariable | null {
  const root = getRootIdentifier(element);
  const declaration = root === null ? null : findDeclaration(module, root);
  const variable = declaration?.declarator.id as Located | undefined;
  if (!declaration || variable?.type !== "Identifier") {
    return null;
  }
  // Renaming `export const` would change the name that other files import
  if (declaration.statement.type === "ExportNamedDeclaration") {
    return null;
  }
  let bindingCount = 0;
  walk(module.ast.program, (node, parent) => {
    if (node.type === "ObjectPattern") {
      // In `const { x } = props`, the value is what's declared
      bindingCount += node.properties.filter(
        (property) =>
          property.type === "ObjectProperty" &&
          property.value.type === "Identifier" &&
          property.value.name === variable.name,
      ).length;
    } else if (
      node.type === "Identifier" &&
      node.name === variable.name &&
      isBinding(node, parent)
    ) {
      bindingCount++;
    }
  });
  return bindingCount === 1
    ? { variable: variable as Located<Identifier>, references: findReferences(module, variable) }
    : null;
}

/** Renames a variable everywhere in its file. */
export function renameVariable(
  output: MagicString,
  module: SourceModule,
  { references, variable }: RenamableVariable,
  name: string,
): void {
  if (name === variable.name) {
    return;
  }
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) {
    throw new EditorError(
      "Names can only have letters, numbers, _, and $, and can't start with a number.",
    );
  }
  if (getUnusedName(module, name) !== name) {
    throw new EditorError(`“${name}” is already used in this file. Choose another name.`);
  }
  const done = new Set<number>();
  for (const reference of [variable, ...references]) {
    // A property like `{ circle }` is found twice, as its key and its value, and keeps its key
    if (done.has(reference.start)) {
      continue;
    }
    done.add(reference.start);
    const parent = getParent(module, reference);
    // Other files import it by the name that it's exported as
    const isExport =
      parent?.type === "ExportSpecifier" && (parent.exported as Located).start === reference.start;
    output.update(
      reference.start,
      // The end of a declaration's name is after its type
      reference.start + variable.name.length,
      isExport ? `${name} as ${variable.name}` : getRenamedCode(parent, variable.name, name),
    );
  }
}

/** Whether a name is where a variable or parameter is declared, rather than where it's used. */
function isBinding(node: Node, parent: Node | null): boolean {
  if (parent !== null && isFunction(parent)) {
    // Methods have keys rather than names of their own
    const id = "id" in parent ? parent.id : null;
    return parent.params.includes(node as never) || id === node;
  }
  switch (parent?.type) {
    case "VariableDeclarator":
      return parent.id === node;
    case "AssignmentPattern":
      return parent.left === node;
    case "ClassDeclaration":
    case "ClassExpression":
      return parent.id === node;
    case "CatchClause":
      return parent.param === node;
    case "ArrayPattern":
      return parent.elements.includes(node as never);
    case "RestElement":
      return parent.argument === node;
    case "TSParameterProperty":
      return parent.parameter === node;
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
      return parent.local === node;
    default:
      return false;
  }
}
