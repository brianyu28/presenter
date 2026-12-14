import type { ListItemType, ListValue } from "../shared/protocol";
import { Located, Node, withoutTypes } from "./ast";
import { getName } from "./bindings";
import { getStaticValue } from "./traceProperties";

type Plain = string | number | boolean;

/** Returns a list that's written out in full, or null if any of it is calculated. */
export function getListValue(node: Node, item: ListItemType): ListValue | null {
  if (node.type !== "ArrayExpression") {
    return null;
  }
  const values: ListValue = [];
  for (const element of node.elements) {
    const value = element === null ? null : getListItem(withoutTypes(element as Located), item);
    if (value === null) {
      return null;
    }
    values.push(value);
  }
  return values;
}

function getListItem(node: Node, item: ListItemType): ListValue[number] | null {
  if (item.kind !== "record") {
    return getPlain(node, item.kind);
  }
  if (node.type !== "ObjectExpression") {
    return null;
  }
  const record: Record<string, Plain> = {};
  for (const property of node.properties) {
    const name =
      property.type === "ObjectProperty" && !property.computed ? getName(property.key) : null;
    const field = item.fields.find((other) => other.name === name);
    const value =
      field && property.type === "ObjectProperty"
        ? getPlain(withoutTypes(property.value as Located), field.kind)
        : null;
    if (field === undefined || value === null) {
      return null;
    }
    record[field.name] = value;
  }
  return record;
}

function getPlain(node: Node, kind: "string" | "number" | "boolean"): Plain | null {
  const value = getStaticValue(node);
  return typeof value === kind ? (value as Plain) : null;
}

/**
 * Returns code for a list. Records go on lines of their own, indented one level more than `indent`,
 * with their fields in the type's order.
 */
export function getListCode(value: ListValue, item: ListItemType, indent: string): string {
  if (item.kind !== "record") {
    return JSON.stringify(value);
  }
  if (value.length === 0) {
    return "[]";
  }
  const lines = value.map((record) => {
    const fields = item.fields
      .filter(({ name }) => typeof record === "object" && record[name] !== undefined)
      .map(({ name }) => {
        const key = /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
        return `${key}: ${JSON.stringify((record as Record<string, Plain>)[name])}`;
      });
    return `${indent}  { ${fields.join(", ")} },`;
  });
  return `[\n${lines.join("\n")}\n${indent}]`;
}

/** Whether a value can be a list of these items, since it comes from the browser. */
export function isListValue(value: unknown, item: ListItemType): value is ListValue {
  const isPlain = (part: unknown, kind: string) => typeof part === kind;
  return (
    Array.isArray(value) &&
    value.every((part) =>
      item.kind !== "record"
        ? isPlain(part, item.kind)
        : typeof part === "object" &&
          part !== null &&
          Object.entries(part).every(([name, field]) =>
            item.fields.some((other) => other.name === name && isPlain(field, other.kind)),
          ),
    )
  );
}
