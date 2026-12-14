import type { Expression, ObjectExpression } from "@babel/types";
import { spawn } from "child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "fs";
import path from "path";

import { DeckImage, ExportKind, HistoryState, ThemeGroup, ThemeValue } from "../shared/protocol";
import { Located, parseSource } from "./ast";
import { EditorError } from "./EditorError";
import { SourceEditor } from "./SourceEditor";
import { isSourceFile, SourceFiles } from "./SourceFiles";

const IMAGE_FILE = /\.(avif|gif|jpe?g|png|svg|webp)$/i;
/** Exports can take a while for long presentations, in milliseconds */
const EXPORT_TIMEOUT = 15 * 60 * 1000;
const EXPORT_TYPES: Record<ExportKind, string> = {
  pdf: "pdf",
  powerpoint: "powerpoint",
  images: "images",
  notes: "notes",
};

/** Things to do with a presentation as a whole: its images, theme, and exports. */
export class DeckTools {
  private isExporting = false;
  /** Files that exports made, which may be outside the presentation if its settings say so */
  private readonly exportedFiles = new Set<string>();

  constructor(
    private readonly files: SourceFiles,
    private readonly editor: SourceEditor,
  ) {}

  /** Returns the images in the presentation's public folder, which objects can show. */
  getImages(): DeckImage[] {
    const publicDirectory = path.join(this.files.root, "public");
    if (!existsSync(publicDirectory)) {
      return [];
    }
    const code = this.getSourceFiles()
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    return findFiles(publicDirectory)
      .filter((file) => IMAGE_FILE.test(file))
      .map((file) => {
        const name = path.relative(publicDirectory, file).split(path.sep).join("/");
        return {
          name,
          size: statSync(file).size,
          isUsed: code.includes(`"${name}"`) || code.includes(`'${name}'`),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Finds colors and fonts that are kept together in constants, like a theme, in the
   * presentation and the libraries that it uses.
   */
  getTheme(): ThemeGroup[] {
    return this.getSourceFiles().flatMap((file) => {
      const code = readFileSync(file, "utf8");
      // Most files don't have any, and don't need to be read closely
      if (!/\bColor\(/.test(code)) {
        return [];
      }
      try {
        return findThemeGroups(code, file).map((group) => ({
          ...group,
          displayPath: path.relative(this.files.root, file),
          isEditable: this.files.isEditable(file),
          isLibrary: !this.isInPresentation(file),
        }));
      } catch {
        return [];
      }
    });
  }

  /** Changes the code for a color or font in a theme, if it's still what it was. */
  setThemeValue(file: string, value: ThemeValue, text: string): Promise<HistoryState> {
    if (!this.files.isEditable(file) || !isSourceFile(file)) {
      throw new EditorError("This file can't be changed here.");
    }
    const code = readFileSync(file, "utf8");
    if (code.slice(value.start, value.end) !== value.code) {
      throw new EditorError(`${path.basename(file)} has changed, so look at the theme again.`);
    }
    const after = code.slice(0, value.start) + text + code.slice(value.end);
    return this.editor.applyEdits([{ file, before: code, after }]);
  }

  /** Exports the presentation with its own copy of Presenter.js, and returns the file. */
  async export(kind: ExportKind): Promise<string> {
    const type = EXPORT_TYPES[kind];
    const cli = path.join(this.files.root, "node_modules", "presenter", "dist", "cli.mjs");
    if (type === undefined) {
      throw new EditorError("This presentation can't be exported that way.");
    }
    if (!existsSync(cli)) {
      throw new EditorError("This presentation's copy of Presenter.js can't export.");
    }
    if (this.isExporting) {
      throw new EditorError("The presentation is already being exported.");
    }
    this.isExporting = true;
    try {
      const output = await run(
        process.execPath,
        [realpathSync(cli), "export", type],
        this.files.root,
      );
      const match = /Exported to (.+) in [\d.]+ seconds/.exec(output);
      if (match === null) {
        throw new EditorError("The export didn't say where it saved to.");
      }
      const file = path.resolve(this.files.root, match[1]!.trim());
      this.exportedFiles.add(file);
      return file;
    } finally {
      this.isExporting = false;
    }
  }

  /** Shows a file that the editor made in the system's file browser. */
  reveal(file: string): void {
    const realFile = path.resolve(this.files.root, file);
    if (
      !(this.isInPresentation(realFile) || this.exportedFiles.has(realFile)) ||
      !existsSync(realFile)
    ) {
      throw new EditorError("That file isn't in the presentation.");
    }
    const [command, args] =
      process.platform === "darwin"
        ? ["open", ["-R", realFile]]
        : process.platform === "win32"
          ? ["explorer", [`/select,${realFile}`]]
          : ["xdg-open", [path.dirname(realFile)]];
    spawn(command, args, { detached: true, stdio: "ignore" }).unref();
  }

  private getSourceFiles(): string[] {
    const directories = [
      this.files.root,
      ...this.files
        .getLibraries()
        .map(({ directory }) => directory)
        // Presenter.js itself isn't part of a presentation's theme, even if it's linked
        .filter(
          (directory) =>
            !directory.split(path.sep).includes("node_modules") &&
            readPackageName(directory) !== "presenter",
        ),
    ];
    return [...new Set(directories.flatMap(findFiles))].filter(isSourceFile);
  }

  private isInPresentation(file: string): boolean {
    const relativePath = path.relative(this.files.root, file);
    return !relativePath.startsWith("..") && !path.isAbsolute(relativePath);
  }
}

/** Returns the colors and fonts in each constant that's an object, or is a color itself. */
export function findThemeGroups(
  code: string,
  file: string,
): Omit<ThemeGroup, "displayPath" | "isEditable" | "isLibrary">[] {
  const groups: Omit<ThemeGroup, "displayPath" | "isEditable" | "isLibrary">[] = [];
  const loose: ThemeValue[] = [];
  for (let statement of parseSource(code, file).program.body) {
    if (statement.type === "ExportNamedDeclaration" && statement.declaration) {
      statement = statement.declaration;
    }
    if (statement.type !== "VariableDeclaration" || statement.kind !== "const") {
      continue;
    }
    for (const { id, init } of statement.declarations) {
      const value = init && unwrap(init);
      if (id.type !== "Identifier" || !value) {
        continue;
      }
      if (value.type === "ObjectExpression") {
        const values = findValues(code, value as Located<ObjectExpression>, [], false);
        if (values.some(({ color }) => color !== null)) {
          groups.push({ file, name: id.name, values });
        }
      } else {
        const color = readColor(value);
        if (color !== null) {
          const { end, start } = value as Located;
          loose.push({
            path: [id.name],
            start,
            end,
            code: code.slice(start, end),
            color,
            font: null,
          });
        }
      }
    }
  }
  if (loose.length > 1) {
    groups.push({ file, name: "", values: loose });
  }
  return groups;
}

function findValues(
  code: string,
  object: Located<ObjectExpression>,
  keys: string[],
  isFont: boolean,
): ThemeValue[] {
  return object.properties.flatMap((property) => {
    if (property.type !== "ObjectProperty" || property.computed) {
      return [];
    }
    const key =
      property.key.type === "Identifier"
        ? property.key.name
        : property.key.type === "StringLiteral"
          ? property.key.value
          : null;
    const value = unwrap(property.value as Expression) as Located<Expression>;
    if (key === null) {
      return [];
    }
    const path = [...keys, key];
    if (value.type === "ObjectExpression") {
      return findValues(
        code,
        value as Located<ObjectExpression>,
        path,
        isFont || (/font/i.test(key) && !/size|weight/i.test(key)),
      );
    }
    const color = readColor(value);
    const font =
      (isFont || /^font(family)?$/i.test(key)) && value.type === "StringLiteral"
        ? value.value
        : null;
    if (color === null && font === null) {
      return [];
    }
    const { end, start } = value;
    return [{ path, start, end, code: code.slice(start, end), color, font }];
  });
}

/** Returns what's in `x as const` and similar. */
function unwrap(node: Expression): Expression {
  return node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "ParenthesizedExpression"
    ? unwrap(node.expression)
    : node;
}

/** Reads `Color(255, 128, 0)` or `Color("#ff8000")`, as long as it only has numbers or a string. */
function readColor(node: Expression): ThemeValue["color"] {
  if (
    node.type !== "CallExpression" ||
    node.callee.type !== "Identifier" ||
    node.callee.name !== "Color"
  ) {
    return null;
  }
  const args = node.arguments;
  if (args.length === 1 && args[0]!.type === "StringLiteral") {
    const hex = /^#?([0-9a-f]{3,8})$/i.exec(args[0].value)?.[1];
    if (hex === undefined || ![3, 4, 6, 8].includes(hex.length)) {
      return null;
    }
    const full = hex.length <= 4 ? hex.replace(/./g, "$&$&") : hex;
    const channel = (index: number) => parseInt(full.slice(index * 2, index * 2 + 2), 16);
    return {
      red: channel(0),
      green: channel(1),
      blue: channel(2),
      alpha: full.length === 8 ? channel(3) / 255 : 1,
    };
  }
  if (
    (args.length === 3 || args.length === 4) &&
    args.every(({ type }) => type === "NumericLiteral")
  ) {
    const [red, green, blue, alpha = 1] = args.map((arg) => (arg as { value: number }).value);
    return { red: red!, green: green!, blue: blue!, alpha };
  }
  return null;
}

function findFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") {
      return [];
    }
    return entry.isDirectory() ? findFiles(file) : entry.isFile() ? [file] : [];
  });
}

/** Runs a command, and returns what it printed if it finishes without failing. */
function run(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let errors = "";
    child.stdout.on("data", (data: Buffer) => (output += data.toString()));
    child.stderr.on("data", (data: Buffer) => (errors += data.toString()));
    const timer = setTimeout(() => child.kill(), EXPORT_TIMEOUT);
    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(output);
      } else {
        const message = errors.trim().split("\n").filter(Boolean).at(-1) ?? "it didn't say why";
        reject(new EditorError(`The export didn't finish: ${message.replace(/^Error: /, "")}`));
      }
    });
  });
}

function readPackageName(directory: string): string | null {
  try {
    const contents = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8")) as {
      name?: string;
    };
    return contents.name ?? null;
  } catch {
    return null;
  }
}
