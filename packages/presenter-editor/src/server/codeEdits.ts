import type { ObjectExpression } from "@babel/types";
import type MagicString from "magic-string";

import { AddTarget, Change, Range } from "../shared/protocol";
import { Located, Node, walk, withoutTypes } from "./ast";
import { EditorError } from "./EditorError";
import { ImportEditor } from "./ImportEditor";
import { insertIntoList, removeFromList } from "./listEdits";
import { PRESENTER } from "./presenterApi";
import { getCalleeName, SourceModule } from "./SourceModules";

/** Makes changes to a file, all of which have to be for that file. */
export function applyChanges(
  output: MagicString,
  imports: ImportEditor,
  module: SourceModule,
  changes: Change[],
): void {
  const importedNames = changes.flatMap((change) => (change.type === "import" ? change.name : []));
  const getCode = (text: string) => imports.addCode(importedNames, text);
  const removals = findRemovals(
    module,
    changes.filter((change) => change.type === "remove-property"),
  );
  for (const change of changes) {
    switch (change.type) {
      case "import":
        imports.add(PRESENTER.package, change.name);
        break;
      case "replace": {
        const text = getCode(change.text);
        // Lines inside a template literal, like a multi-line equation, are part of its text
        output.update(
          change.start,
          change.end,
          text.includes("`")
            ? text
            : text.replaceAll("\n", `\n${getIndentation(module.code, change.start)}`),
        );
        break;
      }
      case "add-properties": {
        const properties = change.properties.map(({ key, text }) => ({ key, text: getCode(text) }));
        const removal =
          change.target === "object" && change.path.length === 0
            ? removals.find(({ object: { end, start } }) => {
                return start === change.start && end === change.end;
              })
            : undefined;
        addProperties(output, module, { ...change, properties }, removal?.properties);
        break;
      }
    }
  }
  removals.forEach((removal) => removeProperties(output, module, removal));
}

/** Returns the spaces before the first thing on the line that a place in some code is on. */
function getIndentation(code: string, position: number): string {
  return /^[^\S\n]*/.exec(code.slice(code.lastIndexOf("\n", position - 1) + 1))![0];
}

/** Properties to remove from an object. */
interface Removal {
  readonly object: Located<ObjectExpression>;
  readonly parent: Node | null;
  readonly properties: Located[];
}

/** Finds the properties to remove, given where their values are. */
function findRemovals(module: SourceModule, ranges: Range[]): Removal[] {
  const removals = new Map<Node, Removal>();
  for (const { end, start } of ranges) {
    walk(module.ast.program, (node, parent) => {
      if (node.type === "ObjectExpression") {
        const property = (node.properties as Located[]).find((candidate) => {
          // Values can have types, like `{ style: "percent" } as const`
          const value = candidate.type === "ObjectProperty" && withoutTypes(candidate.value);
          return value && value.start === start && value.end === end;
        });
        if (property !== undefined) {
          const object = node as Located<ObjectExpression>;
          const removal = removals.get(node) ?? { object, parent, properties: [] };
          removal.properties.push(property);
          removals.set(node, removal);
        }
      }
      return (node as Located).start <= start && (node as Located).end >= end;
    });
  }
  return [...removals.values()];
}

/**
 * Removes properties from an object. A text object's props that are left with nothing in them go
 * too, like `Text("Hi", {})`, which is the same as `Text("Hi")`.
 */
function removeProperties(
  output: MagicString,
  { code }: SourceModule,
  { object, parent, properties }: Removal,
): void {
  const all = object.properties as Located[];
  if (properties.length < all.length) {
    removeFromList(output, code, all, properties);
    return;
  }
  const args = parent?.type === "CallExpression" ? (parent.arguments as Located[]) : [];
  const previous = args[args.indexOf(object) - 1];
  const isTextProps =
    parent?.type === "CallExpression" &&
    getCalleeName(parent.callee) === PRESENTER.text &&
    previous !== undefined &&
    object === args.at(-1);
  if (isTextProps) {
    output.remove(previous.end, object.end);
  } else {
    output.update(object.start, object.end, "{}");
  }
}

export function addProperties(
  output: MagicString,
  module: SourceModule,
  change: Extract<Change, { type: "add-properties" }>,
  /** Properties of the same object that are being removed, which new ones can take the place of */
  removed: Located[] = [],
): void {
  const { end, path, properties, start, target } = change;
  const items = path.reduceRight(
    (children, name) => [`${name}: { ${children.join(", ")} }`],
    properties.map(({ key, text }) => `${key}: ${text}`),
  );
  if (target === "expression") {
    output.appendRight(start, "{ ...").appendLeft(end, `, ${items.join(", ")} }`);
    return;
  }

  const list = findList(module, change);
  if (list === null) {
    throw new EditorError("There's nowhere in this code to add a property.");
  }
  if (target === "object") {
    for (const { end, start } of removed.splice(0, items.length)) {
      output.update(start, end, items.shift()!);
    }
    if (items.length > 0) {
      insertIntoList(output, module.code, list, items, start + 1);
    }
  } else {
    const lastArgument = list.at(-1);
    output.appendLeft(
      lastArgument?.end ?? end - 1,
      `${lastArgument === undefined ? "" : ", "}{ ${items.join(", ")} }`,
    );
  }
}

/** Returns the properties of an object, or the arguments of a call. */
function findList(module: SourceModule, { end, start, target }: AddTarget) {
  let list: Located[] | null = null;
  walk(module.ast.program, (node) => {
    const located = node as Located;
    if (located.start === start && located.end === end) {
      if (target === "object" && node.type === "ObjectExpression") {
        list = node.properties as Located[];
      } else if (target === "call" && node.type === "CallExpression") {
        list = node.arguments as Located[];
      }
    }
    return located.start <= start && located.end >= end;
  });
  return list as Located[] | null;
}
