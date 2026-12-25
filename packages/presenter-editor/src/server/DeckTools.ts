import type { Expression, ObjectExpression } from "@babel/types";
import { spawn } from "child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "fs";
import { createRequire } from "module";
import path from "path";

import {
  EXPORT_PACKAGES,
  Feature,
  FEATURE_PACKAGES,
  ExportKind,
  ExportPackage,
  HistoryState,
  MissingPackages,
  OptionalPackage,
  PublicFile,
  ThemeGroup,
  ThemeValue,
} from "../shared/protocol";
import { Located, parseSource } from "./ast";
import { EditorError } from "./EditorError";
import { SourceEditor } from "./SourceEditor";
import {
  contains,
  findFiles,
  findInstalledPackage,
  isCodeFile,
  readPackageJson,
} from "./fileSystem";
import { PRESENTER } from "./presenterApi";
import { IMAGE_FILES, MODEL_FILES, PublicFileKind } from "./PublicFiles";
import { SourceFiles } from "./SourceFiles";

/** Exports can take a while for long presentations, in milliseconds */
const EXPORT_TIMEOUT = 15 * 60 * 1000;
/** Installing can take a while on a slow connection, in milliseconds */
const INSTALL_TIMEOUT = 5 * 60 * 1000;
/** What Presenter.js says when an export needs packages that aren't installed */
const MISSING_PACKAGES = /To use this export, install ([\w-]+(?: and [\w-]+)*):/;
/** Files that show which package manager a project uses, and the command it adds packages with */
const LOCKFILES: [file: string, command: string][] = [
  ["pnpm-lock.yaml", "pnpm add"],
  ["yarn.lock", "yarn add"],
  ["bun.lock", "bun add"],
  ["bun.lockb", "bun add"],
  ["package-lock.json", "npm install"],
];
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
  getImages(): PublicFile[] {
    return this.getPublicFiles(IMAGE_FILES);
  }

  /** Returns the 3D models in the presentation's public folder, which scenes can show. */
  getModels(): PublicFile[] {
    return this.getPublicFiles(MODEL_FILES);
  }

  private getPublicFiles({ pattern }: PublicFileKind): PublicFile[] {
    const publicDirectory = path.join(this.files.root, "public");
    if (!existsSync(publicDirectory)) {
      return [];
    }
    const code = this.getSourceFiles()
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    return findFiles(publicDirectory)
      .filter((file) => pattern.test(file))
      .map((file) => {
        const name = path.relative(publicDirectory, file).split(path.sep).join("/");
        // Code can refer to a file from the root too, like "/models/house.glb"
        const isUsed = [`"${name}"`, `'${name}'`, `"/${name}"`, `'/${name}'`].some((text) =>
          code.includes(text),
        );
        return { name, size: statSync(file).size, isUsed };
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
  setThemeValue(themeFile: string, value: ThemeValue, text: string): Promise<HistoryState> {
    const file = path.resolve(this.files.root, themeFile);
    if (!this.files.isEditable(file) || !isCodeFile(file)) {
      throw new EditorError("This file can't be changed here.");
    }
    const code = readFileSync(file, "utf8");
    if (code.slice(value.start, value.end) !== value.code) {
      throw new EditorError(`${path.basename(file)} has changed, so look at the theme again.`);
    }
    const after = code.slice(0, value.start) + text + code.slice(value.end);
    return this.editor.applyEdits([{ file, before: code, after }]);
  }

  /**
   * Exports the presentation with its own copy of Presenter.js, and returns the file, or the
   * packages that need to be installed first.
   */
  async export(kind: ExportKind): Promise<{ file: string } | { missing: MissingPackages }> {
    const type = EXPORT_TYPES[kind];
    const library = findInstalledPackage(this.files.root, PRESENTER.package);
    const cli = library && path.join(library, "dist", "cli.mjs");
    if (type === undefined) {
      throw new EditorError("This presentation can't be exported that way.");
    }
    if (cli === null || !existsSync(cli)) {
      throw new EditorError("This presentation's copy of Presenter.js can't export.");
    }
    if (this.isExporting) {
      throw new EditorError("The presentation is already being exported.");
    }
    this.isExporting = true;
    try {
      const { code, output, errors } = await run(
        process.execPath,
        [realpathSync(cli), "export", type],
        this.files.root,
        EXPORT_TIMEOUT,
      );
      if (code !== 0) {
        const packages = getMissingPackages(errors);
        if (packages.length > 0) {
          return { missing: { packages, command: this.getInstallCommand(packages) } };
        }
        throw new EditorError(`The export didn't finish: ${getLastLine(errors)}`);
      }
      const match = /Exported to (.+) in [\d.]+ seconds/.exec(output);
      if (match === null) {
        throw new EditorError("The export didn't say where it saved to.");
      }
      const file = path.resolve(this.files.root, match[1]!.trim());
      this.exportedFiles.add(file);
      return { file };
    } finally {
      this.isExporting = false;
    }
  }

  /** Returns the packages that a feature needs which the presentation doesn't have, if any. */
  getMissingPackages(feature: Feature): MissingPackages | null {
    const require = createRequire(path.join(this.files.root, "package.json"));
    const packages = FEATURE_PACKAGES[feature].filter((name) => {
      try {
        require.resolve(`${name}/package.json`);
        return false;
      } catch (error) {
        // Packages like three are there but don't let their package.json be imported
        return (error as { code?: string }).code !== "ERR_PACKAGE_PATH_NOT_EXPORTED";
      }
    });
    return packages.length === 0 ? null : { packages, command: this.getInstallCommand(packages) };
  }

  /** Installs packages that exports or features need, with the presentation's package manager. */
  async installPackages(packages: readonly OptionalPackage[]): Promise<void> {
    // Only ever installs the packages that the editor knows about, whatever's asked for
    const names = [...EXPORT_PACKAGES, ...Object.values(FEATURE_PACKAGES).flat()].filter((name) =>
      packages.includes(name),
    );
    if (names.length === 0) {
      return;
    }
    const [command, ...args] = this.getInstallCommand(names).split(" ");
    const { code, errors } = await run(command!, args, this.files.root, INSTALL_TIMEOUT, {
      // Package managers are scripts on Windows, which only run in a shell
      shell: process.platform === "win32",
    });
    if (code !== 0) {
      throw new EditorError(
        `Installing ${names.join(" and ")} didn't finish: ${getLastLine(errors)}`,
      );
    }
  }

  /** Returns the command that adds packages with the package manager the presentation uses. */
  private getInstallCommand(packages: readonly string[]): string {
    let directory = this.files.root;
    while (true) {
      const lockfile = LOCKFILES.find(([file]) => existsSync(path.join(directory, file)));
      const parent = path.dirname(directory);
      if (lockfile !== undefined || parent === directory) {
        return `${lockfile?.[1] ?? "npm install"} ${packages.join(" ")}`;
      }
      directory = parent;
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
            readPackageJson(directory)?.name !== PRESENTER.package,
        ),
    ];
    return [...new Set(directories.flatMap((directory) => findFiles(directory)))].filter(
      isCodeFile,
    );
  }

  private isInPresentation(file: string): boolean {
    return contains(this.files.root, file);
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
    node.callee.name !== PRESENTER.color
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

/** Returns the packages that Presenter.js said an export needs, from what it printed. */
function getMissingPackages(errors: string): ExportPackage[] {
  const named = MISSING_PACKAGES.exec(errors)?.[1]?.split(" and ") ?? [];
  return EXPORT_PACKAGES.filter((name) => named.includes(name));
}

function getLastLine(errors: string): string {
  const line = errors.trim().split("\n").filter(Boolean).at(-1) ?? "it didn't say why";
  return line.replace(/^Error: /, "");
}

/** Runs a command, and returns how it exited and what it printed. */
function run(
  command: string,
  args: string[],
  cwd: string,
  timeout: number,
  options: { shell?: boolean } = {},
): Promise<{ code: number | null; output: string; errors: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], ...options });
    let output = "";
    let errors = "";
    child.stdout.on("data", (data: Buffer) => (output += data.toString()));
    child.stderr.on("data", (data: Buffer) => (errors += data.toString()));
    const timer = setTimeout(() => child.kill(), timeout);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output, errors });
    });
  });
}
