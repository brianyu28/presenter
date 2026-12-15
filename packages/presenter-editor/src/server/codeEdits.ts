import type { ImportDeclaration, ImportSpecifier } from "@babel/types";
import type MagicString from "magic-string";

import { AddTarget, Change, Range } from "../shared/protocol";
import { getVariables, Located, renameInExpression, walk } from "./ast";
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

  /** The names of what's newly imported, which new code can't use for anything else */
  get addedNames(): string[] {
    return [...this.newNames.values()].flat().map(({ localName }) => localName);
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

  /**
   * Imports names from Presenter.js that new code uses, and returns the code with whatever they're
   * called in this file, which is something else if the file uses those names already.
   */
  addCode(names: readonly string[], code: string): string {
    const localNames = new Map(names.map((name) => [name, this.add("presenter", name)]));
    return renameInExpression(code, localNames);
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

/**
 * Returns a name that nothing in a file uses yet, by adding a number to the end if it's needed.
 * Other names can also be taken, by code that's about to be added.
 */
export function getUnusedName(
  module: SourceModule,
  name: string,
  takenNames: Iterable<string> = [],
): string {
  // Properties can have the same name as a variable, like `Theme.Color`
  const usedNames = new Set(getVariables(module.ast.program).map((variable) => variable.name));
  for (const takenName of takenNames) {
    usedNames.add(takenName);
  }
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

/** Makes changes to a file, all of which have to be for that file. */
export function applyChanges(
  output: MagicString,
  imports: ImportEditor,
  module: SourceModule,
  changes: Change[],
): void {
  const importedNames = changes.flatMap((change) => (change.type === "import" ? change.name : []));
  const getCode = (text: string) => imports.addCode(importedNames, text);
  for (const change of changes) {
    switch (change.type) {
      case "import":
        imports.add("presenter", change.name);
        break;
      case "replace":
        output.update(
          change.start,
          change.end,
          getCode(change.text).replaceAll("\n", `\n${getIndentation(module.code, change.start)}`),
        );
        break;
      case "add-properties": {
        const properties = change.properties.map(({ key, text }) => ({ key, text: getCode(text) }));
        addProperties(output, module, { ...change, properties });
        break;
      }
      case "remove-property":
        removeProperty(output, module, change);
        break;
    }
  }
}

/** Returns the spaces before the first thing on the line that a place in some code is on. */
function getIndentation(code: string, position: number): string {
  return /^[^\S\n]*/.exec(code.slice(code.lastIndexOf("\n", position - 1) + 1))![0];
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

/** A comment at the end of an item's line, like `circle, // Orbits the box`, which is about it. */
interface TrailingComment {
  /** Where the comment is */
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** Where the comma after the item ends, or the item itself if there isn't one */
  readonly itemEnd: number;
}

const COMMA = /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*,/;
const LINE_COMMENT = /^[^\S\n]*(\/\/[^\n]*|\/\*(?:[^*\n]|\*(?!\/))*\*\/)[^\S\n]*(?=\n|$)/;

/** Returns the comment after an item, if the item is the last thing on its line besides that. */
export function getTrailingComment(code: string, item: Located): TrailingComment | null {
  const comma = COMMA.exec(code.slice(item.end));
  const itemEnd = item.end + (comma?.[0].length ?? 0);
  const comment = LINE_COMMENT.exec(code.slice(itemEnd));
  if (comment === null) {
    return null;
  }
  const start = itemEnd + comment[0].indexOf(comment[1]!);
  return { start, end: start + comment[1]!.length, text: comment[1]!, itemEnd };
}

/** Returns items' code for another list, with the comments that go with them. */
export function getItemsCode(code: string, items: Located[]): string {
  const texts = items.map((item) => {
    const trailing = getTrailingComment(code, item);
    return {
      text: code.slice(getStartWithComments(code, item), item.end),
      comment: trailing?.text ?? null,
    };
  });
  if (texts.every(({ comment, text }) => comment === null && !/\/[/*]/.test(text))) {
    return texts.map(({ text }) => text).join(", ");
  }
  // Comments need lines of their own
  return `\n${texts.map(({ comment, text }) => `${text},${comment === null ? "" : ` ${comment}`}`).join("\n")}\n`;
}

/** Adds items after one that's in a list, using a new line for each if the list does. */
export function insertAfterItem(
  output: MagicString,
  code: string,
  item: Located,
  newItems: string[],
): void {
  const lineStart = code.lastIndexOf("\n", item.start) + 1;
  const indent = code.slice(lineStart, item.start);
  const isOwnLine = /^\s*$/.test(indent);
  const trailing = isOwnLine ? getTrailingComment(code, item) : null;
  if (trailing === null) {
    // Adding straight after the item keeps any comma after it
    const separator = isOwnLine ? `,\n${indent}` : ", ";
    output.appendLeft(item.end, newItems.map((newItem) => separator + newItem).join(""));
    return;
  }
  // The comment is about the item, so the new ones go after it
  const hasComma = trailing.itemEnd > item.end;
  if (!hasComma) {
    output.appendLeft(item.end, ",");
  }
  const lines = newItems.map((newItem) => `\n${indent}${newItem}`).join(",");
  output.appendLeft(trailing.end, hasComma ? `${lines},` : lines);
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
    const trailing = getTrailingComment(code, item);
    const comma = COMMA.exec(code.slice(item.end));
    if (comma !== null) {
      removeWithLine(output, code, start, trailing?.end ?? item.end + comma[0].length);
      continue;
    }
    // There isn't a comma after the last item, so the one before it needs to go instead
    const previousItem = remainingItems.findLast(({ end }) => end <= item.start);
    const previousComma = previousItem && COMMA.exec(code.slice(previousItem.end));
    if (previousItem === undefined || previousComma === null || previousComma === undefined) {
      removeWithLine(output, code, start, trailing?.end ?? item.end);
    } else if (code.slice(previousItem.end, start).includes("\n")) {
      // The item has its own lines, so only the comma before them goes with it
      const commaEnd = previousItem.end + previousComma[0].length;
      output.remove(commaEnd - 1, commaEnd);
      removeWithLine(output, code, start, trailing?.end ?? item.end);
    } else {
      removeWithLine(output, code, previousItem.end, trailing?.end ?? item.end);
    }
  }
}

/** Removes code, along with the rest of its lines if there's nothing else on them. */
/**
 * Removes a statement, with the comments that are about it: the lines of comments right above it,
 * and a comment at the end of its line.
 */
export function removeStatement(output: MagicString, code: string, statement: Located): void {
  const above = /(?:^|\n)((?:[^\S\n]*\/\/[^\n]*\n)+)[^\S\n]*$/.exec(code.slice(0, statement.start));
  const start =
    statement.start -
    (above === null
      ? 0
      : above[1]!.length + /[^\S\n]*$/.exec(code.slice(0, statement.start))![0].length);
  const trailing = /^[^\S\n]*\/\/[^\n]*/.exec(code.slice(statement.end));
  removeWithLine(output, code, start, statement.end + (trailing?.[0].length ?? 0));
}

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
