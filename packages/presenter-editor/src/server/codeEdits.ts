import type { ImportDeclaration, ImportSpecifier } from "@babel/types";
import type MagicString from "magic-string";

import { AddTarget, Change, Range } from "../shared/protocol";
import { Located, walk } from "./ast";
import { getName } from "./bindings";
import { EditorError } from "./EditorError";
import { SourceModule } from "./SourceModules";

/** Adds imports to a file, all at once so that each package is only imported from once. */
export class ImportEditor {
  private readonly declarations: Located<ImportDeclaration>[];
  private readonly newNames = new Map<string, { name: string; localName: string }[]>();

  constructor(private readonly module: SourceModule) {
    this.declarations = module.ast.program.body.filter(
      (statement): statement is Located<ImportDeclaration> =>
        statement.type === "ImportDeclaration" && statement.importKind !== "type",
    );
  }

  /** Returns what to call something from another file or package, importing it if it isn't yet. */
  add(source: string, name: string): string {
    for (const declaration of this.declarations) {
      for (const specifier of declaration.specifiers) {
        const importedName =
          specifier.type === "ImportSpecifier"
            ? specifier.importKind !== "type" && getName(specifier.imported)
            : specifier.type === "ImportDefaultSpecifier" && "default";
        if (declaration.source.value === source && importedName === name) {
          return specifier.local.name;
        }
      }
    }

    const names = this.newNames.get(source) ?? [];
    this.newNames.set(source, names);
    const added = names.find((other) => other.name === name);
    if (added !== undefined) {
      return added.localName;
    }
    const baseName = name === "default" ? getPascalCase(source.split("/").at(-1)!) : name;
    const localName = getUnusedName(this.module, baseName);
    names.push({ name, localName });
    return localName;
  }

  apply(output: MagicString): void {
    const { code } = this.module;
    for (const [source, names] of this.newNames) {
      const items = names
        .filter(({ name }) => name !== "default")
        .sort((a, b) => compareNames(a.name, b.name))
        .map(({ localName, name }) => (name === localName ? name : `${name} as ${localName}`));
      const defaultName = names.find(({ name }) => name === "default")?.localName;

      const specifiers = this.declarations
        .find((declaration) => declaration.source.value === source)
        ?.specifiers.filter(
          (specifier): specifier is Located<ImportSpecifier> =>
            specifier.type === "ImportSpecifier",
        );
      if (defaultName === undefined && specifiers !== undefined && specifiers.length > 0) {
        addSpecifiers(output, code, specifiers, items);
        continue;
      }

      const clauses = [defaultName, items.length > 0 && `{ ${items.join(", ")} }`].filter(Boolean);
      const statement = `import ${clauses.join(", ")} from ${JSON.stringify(source)};`;
      const lastImport = this.declarations.at(-1);
      if (lastImport === undefined) {
        output.prependLeft(0, `${statement}\n\n`);
      } else if (source.startsWith(".")) {
        output.appendLeft(lastImport.end, `\n${statement}`);
      } else {
        output.prependLeft(this.declarations[0]!.start, `${statement}\n`);
      }
    }
  }
}

/** Returns a name that nothing in a file uses yet, by adding a number to the end if it's needed. */
export function getUnusedName(module: SourceModule, name: string): string {
  const usedNames = getNames(module);
  for (let number = 1; ; number++) {
    const candidate = number === 1 ? name : `${name.replace(/\d+$/, "")}${number}`;
    if (!usedNames.has(candidate) && !RESERVED_NAMES.has(candidate)) {
      return candidate;
    }
  }
}

const RESERVED_NAMES = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends " +
    "false finally for function if import in instanceof let new null package return static super " +
    "switch this throw true try typeof var void while with yield"
  ).split(" "),
);

function getNames(module: SourceModule): Set<string> {
  const names = new Set<string>();
  walk(module.ast.program, (node) => {
    if (node.type === "Identifier") {
      names.add(node.name);
    }
  });
  return names;
}

/** Returns words as a name like `QuarterlyResults`. */
export function getPascalCase(text: string): string {
  const name = text
    .normalize("NFKD")
    .replace(/[̀-ͯ'’]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("");
  return /^\d/.test(name) ? `_${name}` : name;
}

/** Makes a change to a file, other than adding imports to it. */
export function applyChange(
  output: MagicString,
  module: SourceModule,
  change: Exclude<Change, { type: "import" }>,
): void {
  switch (change.type) {
    case "replace":
      output.update(change.start, change.end, change.text);
      break;
    case "add-properties":
      addProperties(output, module, change);
      break;
    case "remove-property":
      removeProperty(output, module, change);
      break;
  }
}

function removeProperty(output: MagicString, module: SourceModule, { end, start }: Range): void {
  walk(module.ast.program, (node) => {
    if (node.type === "ObjectExpression") {
      const properties = node.properties as Located[];
      const property = properties.find((candidate) => {
        const value = candidate.type === "ObjectProperty" && (candidate.value as Located);
        return value && value.start === start && value.end === end;
      });
      if (property !== undefined) {
        removeFromList(output, module.code, properties, [property]);
      }
    }
    return (node as Located).start <= start && (node as Located).end >= end;
  });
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

/** Returns where an item starts, including any comments on the lines directly above it. */
export function getStartWithComments(code: string, item: Located): number {
  const comments =
    /(?:^|\n)[^\S\n]*((?:(?:\/\/[^\n]*|\/\*(?:[^*]|\*(?!\/))*\*\/)\s*?\n[^\S\n]*)+)$/.exec(
      code.slice(0, item.start),
    );
  return item.start - (comments?.[1]!.length ?? 0);
}

/** Adds items after one that's in a list, using a new line for each if the list does. */
export function insertAfterItem(
  output: MagicString,
  code: string,
  item: Located,
  newItems: string[],
): void {
  // Adding straight after the item keeps any comma after it
  const lineStart = code.lastIndexOf("\n", item.start) + 1;
  const indent = code.slice(lineStart, item.start);
  const separator = /^\s*$/.test(indent) ? `,\n${indent}` : ", ";
  output.appendLeft(item.end, newItems.map((newItem) => separator + newItem).join(""));
}

/** Adds an item before one that's in a list, on its own line if the other one is. */
export function insertBeforeItem(
  output: MagicString,
  code: string,
  item: Located,
  newItem: string,
): void {
  const lineStart = code.lastIndexOf("\n", item.start) + 1;
  const indent = code.slice(lineStart, item.start);
  const separator = /^\s*$/.test(indent) ? `,\n${indent}` : ", ";
  output.appendLeft(getStartWithComments(code, item), newItem + separator);
}

/** Adds to the end of a list, like an object's properties. */
export function insertIntoList(
  output: MagicString,
  code: string,
  existingItems: Located[],
  newItems: string[],
  emptyPosition: number,
): void {
  const lastItem = existingItems.at(-1);
  if (lastItem === undefined) {
    output.appendLeft(emptyPosition, ` ${newItems.join(", ")} `);
  } else {
    insertAfterItem(output, code, lastItem, newItems);
  }
}

/** Removes some of a list's items, along with their comments, commas, and lines. */
export function removeFromList(
  output: MagicString,
  code: string,
  items: Located[],
  removedItems: Located[],
): void {
  const remainingItems = items.filter((item) => !removedItems.includes(item));
  for (const item of removedItems) {
    const start = getStartWithComments(code, item);
    const comma = /^\s*,/.exec(code.slice(item.end));
    if (comma !== null) {
      removeWithLine(output, code, start, item.end + comma[0].length);
    } else {
      // There isn't a comma after the last item, so the one before it needs to go instead
      const previousItem = remainingItems.findLast(({ end }) => end <= item.start);
      removeWithLine(output, code, previousItem?.end ?? item.start, item.end);
    }
  }
}

/** Removes code, along with the rest of its lines if there's nothing else on them. */
export function removeWithLine(
  output: MagicString,
  code: string,
  start: number,
  end: number,
): void {
  const before = /(^|\n)[^\S\n]*$/.exec(code.slice(0, start));
  const after = /^[^\S\n]*(\n|$)/.exec(code.slice(end));
  if (before !== null && after !== null) {
    output.remove(before.index + before[1]!.length, end + after[0].length);
  } else {
    const space = /^[^\S\n]*/.exec(code.slice(end))![0];
    output.remove(start, end + space.length);
  }
}

/** Adds names to an import, in alphabetical order if that's how the others are. */
function addSpecifiers(
  output: MagicString,
  code: string,
  specifiers: Located<ImportSpecifier>[],
  items: string[],
): void {
  const names = specifiers.map(({ imported }) => getName(imported) ?? "");
  const isSorted = names.every(
    (name, index) => index === 0 || compareNames(names[index - 1]!, name) <= 0,
  );
  const getNext = (item: string) =>
    isSorted
      ? specifiers.find((_, index) => compareNames(names[index]!, item.split(" ")[0]!) > 0)
      : undefined;
  for (const item of items) {
    const next = getNext(item);
    if (next !== undefined) {
      output.appendLeft(next.start, `${item}, `);
    }
  }
  const lastItems = items.filter((item) => getNext(item) === undefined);
  if (lastItems.length > 0) {
    insertIntoList(output, code, specifiers, lastItems, 0);
  }
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base" });
}
