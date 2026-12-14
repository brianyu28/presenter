import type { CallExpression, ObjectExpression } from "@babel/types";
import path from "path";

import { Definition, Expression, SiteId, SiteInfo, Source, StaticValue } from "../shared/protocol";
import { Located, Node, walk, withoutTypes } from "./ast";
import { getNumber, getSiteId, isHelperCall, SourceModule, SourceModules } from "./SourceModules";

/** Describes a call, and where in its arguments the properties of an object might come from. */
export function inspectSite(
  modules: SourceModules,
  site: SiteId,
  root: string,
  isEditable: (file: string) => boolean,
): SiteInfo | null {
  const found = modules.getCall(site);
  if (found === null) {
    return null;
  }

  const { call, module } = found;
  const properties = getPropertiesObject(call);
  const argumentSources = call.arguments
    .filter((argument) => argument !== properties && argument.type !== "SpreadElement")
    .map((argument): Source => ({
      type: "argument",
      expression: getExpression(module, withoutTypes(argument)),
    }));

  const callee = call.callee as Located;
  return {
    id: site,
    start: call.start,
    end: call.end,
    file: module.file,
    displayPath: path.relative(root, module.file),
    line: call.loc?.start.line ?? 1,
    column: (call.loc?.start.column ?? 0) + 1,
    callee: module.code.slice(callee.start, callee.end),
    isEditable: isEditable(module.file),
    sources: [
      ...(properties === null ? [] : getSources(module, properties, [])),
      ...argumentSources,
    ],
    hasProperties: properties !== null,
    nestedObjects: properties === null ? [] : getNestedObjects(properties).map(([key]) => key),
  };
}

/** Returns the object in a call's arguments that gives an object's properties. */
export function getPropertiesObject(call: CallExpression): Located<ObjectExpression> | null {
  const objects = call.arguments
    .map(withoutTypes)
    .filter(
      (argument): argument is Located<ObjectExpression> => argument.type === "ObjectExpression",
    );

  // An animation's properties come before its options
  return (call.arguments.length > 2 ? objects[0] : objects.at(-1)) ?? null;
}

export function getNestedObjects(object: ObjectExpression): [string, Located<ObjectExpression>][] {
  return object.properties.flatMap((property) => {
    const key = getPropertyKey(property);
    if (key === null || property.type !== "ObjectProperty") {
      return [];
    }
    const value = withoutTypes(property.value);
    return value.type === "ObjectExpression" ? [[key, value as Located<ObjectExpression>]] : [];
  });
}

function getSources(
  module: SourceModule,
  object: ObjectExpression,
  objectPath: string[],
): Source[] {
  const sources = object.properties.flatMap((property): Source[] => {
    if (property.type === "SpreadElement") {
      const expression = getExpression(module, withoutTypes(property.argument));
      return [{ type: "spread", path: objectPath, expression }];
    }

    const key = getPropertyKey(property);
    // Replacing a shorthand property, like `{ x }`, would also need to add its name
    if (key === null || property.type !== "ObjectProperty" || property.shorthand) {
      return [];
    }
    const expression = getExpression(module, withoutTypes(property.value));
    return [{ type: "property", key, path: objectPath, expression }];
  });

  const nested = getNestedObjects(object).flatMap(([key, value]) =>
    objectPath.length < 1 ? getSources(module, value, [...objectPath, key]) : [],
  );
  // Later properties replace earlier ones
  return [...sources.reverse(), ...nested];
}

function getPropertyKey(property: ObjectExpression["properties"][number]): string | null {
  if (property.type !== "ObjectProperty" || property.computed) {
    return null;
  }
  return property.key.type === "Identifier"
    ? property.key.name
    : property.key.type === "StringLiteral"
      ? property.key.value
      : null;
}

function getExpression(module: SourceModule, node: Located, canFollow = true): Expression {
  const { start, end } = node;
  const base = { start, end, text: module.code.slice(start, end) };

  const value = getStaticValue(node);
  if (value !== undefined) {
    return { ...base, kind: "value", value };
  }
  if (node.type === "CallExpression" && isHelperCall(node)) {
    const index = module.calls.indexOf(node as Located<CallExpression>);
    const args = node.arguments.map((argument) => {
      const { start, end } = argument as Located;
      return { start, end, value: getNumber(argument) ?? 0 };
    });
    return { ...base, kind: "helper", site: getSiteId(module.key, index), args };
  }
  if (node.type === "Identifier") {
    const definition = canFollow ? getDefinition(module, node.name) : null;
    return { ...base, kind: "reference", definition };
  }
  if (node.type === "MemberExpression") {
    return { ...base, kind: "reference", definition: null };
  }
  return { ...base, kind: "other" };
}

function getDefinition(module: SourceModule, name: string): Definition | null {
  for (const statement of module.ast.program.body) {
    const isExported = statement.type === "ExportNamedDeclaration";
    const declaration = isExported ? statement.declaration : statement;
    if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") {
      continue;
    }
    for (const { id, init } of declaration.declarations) {
      if (id.type === "Identifier" && id.name === name && init) {
        const expression = getExpression(module, withoutTypes(init), false);
        return { name, expression, isExported, useCount: countUses(module, name) };
      }
    }
  }
  return null;
}

function countUses(module: SourceModule, name: string): number {
  let count = 0;
  walk(module.ast.program, (node, parent) => {
    const isName =
      (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) ||
      (parent?.type === "ObjectProperty" && parent.key === node && !parent.shorthand) ||
      (parent?.type === "VariableDeclarator" && parent.id === node);
    if (node.type === "Identifier" && node.name === name && !isName) {
      count++;
    }
  });
  return count;
}

/** Returns the value of code that's written out in full, or `undefined` if it has to be run. */
function getStaticValue(node: Node): StaticValue | undefined {
  switch (node.type) {
    case "StringLiteral":
    case "BooleanLiteral":
      return node.value;
    case "NullLiteral":
      return null;
    case "TemplateLiteral":
      return node.expressions.length === 0
        ? (node.quasis[0]?.value.cooked ?? undefined)
        : undefined;
    case "ArrayExpression": {
      const values = node.elements.map((element) =>
        element === null ? undefined : getStaticValue(element),
      );
      return values.includes(undefined) ? undefined : (values as StaticValue[]);
    }
    default:
      return getNumber(node) ?? undefined;
  }
}
