import type { ObjectExpression } from "@babel/types";
import type MagicString from "magic-string";

import { AddTarget, Change, Range } from "../shared/protocol";
import { Located, Node, walk } from "./ast";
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
  const removals: Range[] = [];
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
        addProperties(output, module, { ...change, properties });
        break;
      }
      case "remove-property":
        removals.push(change);
        break;
    }
  }
  removeProperties(output, module, removals);
}

/** Returns the spaces before the first thing on the line that a place in some code is on. */
function getIndentation(code: string, position: number): string {
  return /^[^\S\n]*/.exec(code.slice(code.lastIndexOf("\n", position - 1) + 1))![0];
}

/**
 * Removes properties, given where their values are. A text object's props that are left with
 * nothing in them go too, like `Text("Hi", {})`, which is the same as `Text("Hi")`.
 */
function removeProperties(output: MagicString, module: SourceModule, ranges: Range[]): void {
  const objects = new Map<Located, { removed: Located[]; parent: Node | null }>();
  for (const { end, start } of ranges) {
    walk(module.ast.program, (node, parent) => {
      if (node.type === "ObjectExpression") {
        const property = (node.properties as Located[]).find((candidate) => {
          const value = candidate.type === "ObjectProperty" && (candidate.value as Located);
          return value && value.start === start && value.end === end;
        });
        if (property !== undefined) {
          const found = objects.get(node as Located) ?? { removed: [], parent };
          found.removed.push(property);
          objects.set(node as Located, found);
        }
      }
      return (node as Located).start <= start && (node as Located).end >= end;
    });
  }
  for (const [object, { parent, removed }] of objects) {
    const properties = (object as Located<ObjectExpression>).properties as Located[];
    const args = parent?.type === "CallExpression" ? (parent.arguments as Located[]) : [];
    const index = args.indexOf(object);
    const isTextProps =
      parent?.type === "CallExpression" &&
      getCalleeName(parent.callee) === PRESENTER.text &&
      index > 0 &&
      index === args.length - 1;
    if (isTextProps && removed.length === properties.length) {
      output.remove(args[index - 1]!.end, object.end);
    } else {
      removeFromList(output, module.code, properties, removed);
    }
  }
}

export function addProperties(
  output: MagicString,
  module: SourceModule,
  change: Extract<Change, { type: "add-properties" }>,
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
    insertIntoList(output, module.code, list, items, start + 1);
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
