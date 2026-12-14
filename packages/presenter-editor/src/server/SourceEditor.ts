import { readFileSync, writeFileSync } from "fs";

import type { ImportSpecifier } from "@babel/types";
import MagicString from "magic-string";

import { Change, HistoryState } from "../shared/protocol";
import { Located } from "./ast";
import { EditorError } from "./EditorError";
import { getNestedObjects, getPropertiesObject } from "./inspectSite";
import { SourceModule, SourceModules } from "./SourceModules";

interface FileEdit {
  readonly file: string;
  readonly before: string;
  readonly after: string;
}

/** Changes a presentation's source code, and keeps track of changes so they can be undone. */
export class SourceEditor {
  private readonly undoStack: FileEdit[][] = [];
  private readonly redoStack: FileEdit[][] = [];

  constructor(
    private readonly modules: SourceModules,
    private readonly isEditable: (file: string) => boolean,
  ) {}

  edit(changes: Change[]): HistoryState {
    const changesByModule = new Map<SourceModule, Change[]>();
    for (const change of changes) {
      const module = this.modules.getCall(change.site)?.module;
      if (module === undefined) {
        throw new EditorError("The code has changed since this was selected. Try again.");
      }
      changesByModule.set(module, [...(changesByModule.get(module) ?? []), change]);
    }

    const edits = Array.from(changesByModule, ([module, moduleChanges]): FileEdit => ({
      file: module.file,
      before: module.code,
      after: this.getEditedCode(module, moduleChanges),
    })).filter(({ before, after }) => before !== after);
    if (edits.length > 0) {
      writeEdits(edits);
      this.undoStack.push(edits);
      this.redoStack.length = 0;
    }
    return this.getState(edits.length > 0);
  }

  undo(): HistoryState {
    const edits = this.undoStack.at(-1);
    if (edits !== undefined) {
      writeEdits(edits.map(({ file, before, after }) => ({ file, before: after, after: before })));
      this.undoStack.pop();
      this.redoStack.push(edits);
    }
    return this.getState(edits !== undefined);
  }

  redo(): HistoryState {
    const edits = this.redoStack.at(-1);
    if (edits !== undefined) {
      writeEdits(edits);
      this.redoStack.pop();
      this.undoStack.push(edits);
    }
    return this.getState(edits !== undefined);
  }

  private getState(didChange: boolean): HistoryState {
    return { canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0, didChange };
  }

  private getEditedCode(module: SourceModule, changes: Change[]): string {
    if (!this.isEditable(module.file)) {
      throw new EditorError("This code is in a library, so it can't be edited here.");
    }

    const output = new MagicString(module.code);
    for (const change of changes) {
      switch (change.type) {
        case "replace":
          output.update(change.start, change.end, change.text);
          break;
        case "add-properties":
          addProperties(output, module, change);
          break;
        case "import":
          addImport(output, module, change.name);
          break;
      }
    }
    return output.toString();
  }
}

/** Writes to files, as long as none of them have been changed by something else. */
function writeEdits(edits: FileEdit[]): void {
  for (const { before, file } of edits) {
    if (readFileSync(file, "utf8") !== before) {
      throw new EditorError(
        "This file has been changed outside of the editor, so it was left alone.",
      );
    }
  }
  for (const { after, file } of edits) {
    writeFileSync(file, after);
  }
}

function addProperties(
  output: MagicString,
  module: SourceModule,
  { path, properties, site }: Extract<Change, { type: "add-properties" }>,
): void {
  const call = module.calls[Number(site.split(":")[1])];
  if (call === undefined) {
    return;
  }

  let object = getPropertiesObject(call);
  for (const name of path) {
    const nested = object && getNestedObjects(object).find(([key]) => key === name);
    object = nested?.[1] ?? null;
    if (object === null) {
      throw new EditorError("There's nowhere in this call to add a property.");
    }
  }

  const items = properties.map(({ key, text }) => `${key}: ${text}`);
  if (object !== null) {
    insertIntoList(output, module.code, object.properties as Located[], items, object.start + 1);
    return;
  }
  const lastArgument = call.arguments.at(-1) as Located | undefined;
  output.appendLeft(
    lastArgument?.end ?? call.end - 1,
    `${lastArgument === undefined ? "" : ", "}{ ${items.join(", ")} }`,
  );
}

function addImport(output: MagicString, module: SourceModule, name: string): void {
  const imports = module.ast.program.body.filter(
    (statement) => statement.type === "ImportDeclaration" && statement.importKind !== "type",
  ) as Located<
    Extract<SourceModule["ast"]["program"]["body"][number], { type: "ImportDeclaration" }>
  >[];

  const isImported = imports.some(({ specifiers }) =>
    specifiers.some((specifier) => specifier.local.name === name),
  );
  if (isImported) {
    return;
  }

  const specifiers = imports
    .find(({ source }) => source.value === "presenter")
    ?.specifiers.filter(
      (specifier): specifier is ImportSpecifier => specifier.type === "ImportSpecifier",
    );
  if (specifiers !== undefined && specifiers.length > 0) {
    insertIntoList(output, module.code, specifiers as Located[], [name], 0);
  } else {
    output.prependLeft(imports[0]?.start ?? 0, `import { ${name} } from "presenter";\n`);
  }
}

/** Adds to the end of a list, like an object's properties, using new lines if the list does. */
function insertIntoList(
  output: MagicString,
  code: string,
  existingItems: Located[],
  newItems: string[],
  emptyPosition: number,
): void {
  const lastItem = existingItems.at(-1);
  if (lastItem === undefined) {
    output.appendLeft(emptyPosition, ` ${newItems.join(", ")} `);
    return;
  }

  // Adding straight after the last item keeps any trailing comma at the end
  const lineStart = code.lastIndexOf("\n", lastItem.start) + 1;
  const indent = code.slice(lineStart, lastItem.start);
  const separator = /^\s*$/.test(indent) ? `,\n${indent}` : ", ";
  output.appendLeft(lastItem.end, newItems.map((item) => separator + item).join(""));
}
