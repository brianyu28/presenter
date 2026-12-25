import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import path from "path";

import MagicString from "magic-string";

import { Change, HistoryState } from "../shared/protocol";
import { parseSource } from "./ast";
import { applyChanges } from "./codeEdits";
import { EditorError, StaleCodeError } from "./EditorError";
import { isCodeFile } from "./fileSystem";
import { Formatter } from "./formatCode";
import { ImportEditor } from "./ImportEditor";
import { SourceFiles } from "./SourceFiles";
import { SourceModule, SourceModules } from "./SourceModules";

/** What's in a file, or null if there isn't one. Anything that isn't code is a buffer. */
type Contents = string | Buffer | null;

export interface FileChange {
  readonly file: string;
  readonly before: Contents;
  readonly after: Contents;
}

interface FileEdit extends FileChange {
  /** The file as it was before the edit, if it was already part of the presentation */
  readonly module?: SourceModule;
}

/** Changes a presentation's source code, and keeps track of changes so they can be undone. */
export class SourceEditor {
  private readonly undoStack: FileEdit[][] = [];
  private readonly redoStack: FileEdit[][] = [];
  private readonly formatter: Formatter;
  /** A file that was saved as it was typed, which can be saved again in the same step */
  private typedFile: { file: string; time: number } | null = null;

  constructor(
    private readonly modules: SourceModules,
    private readonly files: SourceFiles,
  ) {
    this.formatter = new Formatter(files.root);
  }

  /**
   * Saves code that was typed, as long as nothing else has changed the file. Saves soon after
   * each other are one step, so that undoing doesn't take away a letter at a time.
   */
  saveTypedCode(file: string, before: string, after: string): HistoryState {
    if (!isUnchanged(file, before)) {
      throw new EditorError(`${path.basename(file)} has been changed by something else.`);
    }
    this.checkEdits([{ file, before, after }]);
    const isAmending =
      this.typedFile?.file === file && Date.now() - this.typedFile.time < TYPING_STEP_TIME;
    const edit: FileEdit = { file, before, after };
    writeEdits([edit]);
    this.addStep([edit], isAmending);
    const state = this.getState(true);
    this.typedFile = { file, time: Date.now() };
    return state;
  }

  edit(changes: Change[], isAmending: boolean): Promise<HistoryState> {
    return this.applyEdits(this.getEdits(changes, []), isAmending);
  }

  /** Writes new versions of files, as a single step that can be undone. */
  async applyEdits(newEdits: FileEdit[], isAmending = false): Promise<HistoryState> {
    this.checkEdits(newEdits);
    const edits = await this.format(newEdits);
    if (edits.length > 0) {
      writeEdits(edits);
      this.addStep(edits, isAmending);
    }
    return this.getState(edits.length > 0);
  }

  /** Adds a step that can be undone, or adds to the last one if nothing else has changed since. */
  private addStep(edits: FileEdit[], isAmending: boolean): void {
    const last = this.undoStack.at(-1) ?? [];
    const canAmend = edits.every(({ before, file }) =>
      last.every((edit) => edit.file !== file || edit.after === before),
    );
    const previousEdits = (isAmending && canAmend && this.undoStack.pop()) || [];
    this.undoStack.push(combineEdits(previousEdits, edits));
    this.redoStack.length = 0;
  }

  /** Keeps track of changes that something else has made to files, so that they can be undone. */
  async recordChanges(before: Map<string, Buffer>, after: Map<string, Buffer>) {
    const edits: FileEdit[] = [];
    for (const file of new Set([...before.keys(), ...after.keys()])) {
      const oldContents = before.get(file) ?? null;
      const newContents = after.get(file) ?? null;
      if (oldContents === null || newContents === null || !oldContents.equals(newContents)) {
        edits.push({
          file,
          before: oldContents,
          after:
            newContents === null || !isCodeFile(file)
              ? newContents
              : await this.formatter.format(
                  file,
                  oldContents?.toString() ?? null,
                  newContents.toString(),
                ),
        });
      }
    }
    if (edits.length > 0) {
      writeEdits(edits.map((edit) => ({ ...edit, before: after.get(edit.file) ?? null })));
      this.undoStack.push(edits);
      this.redoStack.length = 0;
    }
    return {
      history: this.getState(edits.length > 0),
      files: edits.map(({ file }) => file),
      edits: edits.map(({ after, before, file }): FileChange => ({ file, before, after })),
    };
  }

  /**
   * Puts files back to how they were, as a step that can be undone, if they haven't changed.
   * Settings files are only put back if the changes are known to be ones that the editor made.
   */
  revert(changes: FileChange[], canChangeSettings = false): HistoryState {
    const edits = changes.map(({ after, before, file }) => ({
      file,
      before: after,
      after: before,
    }));
    if (!canChangeSettings) {
      this.checkEdits(edits);
    }
    for (const { before, file } of edits) {
      if (!isUnchanged(file, before)) {
        throw new EditorError(
          `${path.basename(file)} has changed since then, so this can’t be undone on its own.`,
        );
      }
    }
    writeEdits(edits);
    this.undoStack.push(edits);
    this.redoStack.length = 0;
    return this.getState(edits.length > 0);
  }

  async replaceEdit(changes: Change[]): Promise<HistoryState> {
    const previousEdits = this.undoStack.at(-1) ?? [];
    const newEdits = this.getEdits(changes, previousEdits);
    this.checkEdits(newEdits);
    const edits = await this.format(newEdits);
    const files = new Set([...previousEdits, ...edits].map(({ file }) => file));
    const transitions = Array.from(files, (file) => {
      const previousEdit = previousEdits.find((edit) => edit.file === file);
      const edit = edits.find((other) => other.file === file);
      const original = (previousEdit ?? edit)!.before;
      return { file, before: previousEdit?.after ?? original, after: edit?.after ?? original };
    }).filter(({ after, before }) => before !== after);

    writeEdits(transitions);
    this.undoStack.pop();
    if (edits.length > 0) {
      this.undoStack.push(edits);
    }
    this.redoStack.length = 0;
    return this.getState(transitions.length > 0);
  }

  /** Returns what changes do to each file, which can be as it was before some other edits. */
  private getEdits(changes: Change[], laterEdits: FileEdit[]): FileEdit[] {
    const changesByModule = new Map<SourceModule, Change[]>();
    for (const change of changes) {
      const module =
        laterEdits.find((edit) => edit.module?.key === change.module)?.module ??
        this.modules.getModule(change.module);
      if (module === null) {
        throw new StaleCodeError();
      }
      changesByModule.set(module, [...(changesByModule.get(module) ?? []), change]);
    }
    return Array.from(changesByModule, ([module, moduleChanges]) => ({
      module,
      file: module.file,
      before: module.code,
      after: this.getEditedCode(module, moduleChanges),
    })).filter(({ before, after }) => before !== after);
  }

  /**
   * Refuses edits to settings files, which run as code outside of the presentation. The page that
   * asks for edits also runs the presentation's code, so it can't be what decides to change them.
   */
  private checkEdits(edits: readonly FileChange[]): void {
    const settings = edits.find(({ file }) => this.files.isProtected(file));
    if (settings !== undefined) {
      throw new EditorError(
        `${path.basename(settings.file)} is a settings file, so it can’t be changed here.`,
      );
    }
  }

  private async format(edits: FileEdit[]): Promise<FileEdit[]> {
    const formattedEdits = await Promise.all(
      edits.map(async (edit) => {
        const { after, before, file } = edit;
        return typeof after !== "string" || Buffer.isBuffer(before)
          ? edit
          : { ...edit, after: await this.formatter.format(file, before, after) };
      }),
    );
    const changed = formattedEdits.filter(({ before, after }) => before !== after);
    // An edit should never break a file, but if it would, it's better to not make it at all
    for (const { after, file } of changed) {
      if (typeof after === "string" && isCodeFile(file)) {
        try {
          parseSource(after, file);
        } catch (cause) {
          throw new EditorError(
            `This would have left ${path.basename(file)} with code that doesn't work, so nothing was changed.`,
            { cause },
          );
        }
      }
    }
    return changed;
  }

  undo(): HistoryState {
    const edits = this.undoStack.at(-1);
    // A step that can't be undone anymore is dropped, so that the ones before it still can be
    const changed = edits?.find(({ file, after }) => !isUnchanged(file, after));
    if (changed !== undefined) {
      this.undoStack.pop();
      throw new EditorError(
        `${path.basename(changed.file)} has been changed outside of the editor, so this can no longer be undone.`,
      );
    }
    if (edits !== undefined) {
      writeEdits(edits.map(({ file, before, after }) => ({ file, before: after, after: before })));
      this.undoStack.pop();
      this.redoStack.push(edits);
    }
    return this.getState(edits !== undefined);
  }

  redo(): HistoryState {
    // Like when undoing, a step that can't be redone anymore is dropped
    const edits = this.redoStack.pop();
    if (edits !== undefined) {
      writeEdits(edits);
      this.undoStack.push(edits);
    }
    return this.getState(edits !== undefined);
  }

  getHistory(): HistoryState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      didChange: false,
    };
  }

  private getState(didChange: boolean): HistoryState {
    // Anything besides typing ends a step of typing
    this.typedFile = null;
    return { ...this.getHistory(), didChange };
  }

  private getEditedCode(module: SourceModule, changes: Change[]): string {
    if (!this.files.isEditable(module.file)) {
      throw new EditorError("This code is in a library that can't be edited here.");
    }

    const output = new MagicString(module.code);
    const imports = new ImportEditor(module);
    applyChanges(output, imports, module, changes);
    imports.apply(output);
    return output.toString();
  }
}

/** How long after typing is saved that more typing is part of the same step, in milliseconds */
const TYPING_STEP_TIME = 10_000;

/** Returns edits that do the same thing as making some edits and then some others. */
function combineEdits(firstEdits: FileEdit[], secondEdits: FileEdit[]): FileEdit[] {
  const edits = new Map(firstEdits.map((edit) => [edit.file, edit]));
  for (const edit of secondEdits) {
    const firstEdit = edits.get(edit.file);
    edits.set(edit.file, firstEdit ? { ...firstEdit, after: edit.after } : edit);
  }
  return [...edits.values()];
}

/** Writes to files, as long as none of them have been changed by something else. */
function writeEdits(edits: FileChange[]): void {
  for (const { before, file } of edits) {
    if (!isUnchanged(file, before)) {
      throw new EditorError(
        `${path.basename(file)} has been changed outside of the editor, so it was left alone.`,
      );
    }
  }

  // Files are added before anything uses them, and removed after nothing does
  const getOrder = ({ after, before }: FileChange) =>
    before === null ? 0 : after === null ? 2 : 1;
  const written: FileChange[] = [];
  try {
    for (const edit of edits.toSorted((a, b) => getOrder(a) - getOrder(b))) {
      if (!isUnchanged(edit.file, edit.after)) {
        written.push(edit);
        writeContents(edit.file, edit.after);
      }
    }
  } catch (error) {
    // A step is all or nothing, so files that were already written are put back
    for (const { before, file } of written.toReversed()) {
      try {
        writeContents(file, before);
      } catch {
        // The original error says more about what went wrong
      }
    }
    throw error;
  }
}

function writeContents(file: string, contents: Contents): void {
  if (contents === null) {
    rmSync(file, { force: true });
  } else {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
}

function isUnchanged(file: string, contents: Contents): boolean {
  if (contents === null || !existsSync(file)) {
    return contents === null && !existsSync(file);
  }
  return Buffer.isBuffer(contents)
    ? contents.equals(readFileSync(file))
    : contents === readFileSync(file, "utf8");
}
