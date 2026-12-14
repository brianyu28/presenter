import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "fs";
import path from "path";

import { parseSource } from "./ast";
import { getDeclaredNames } from "./bindings";

interface Package {
  readonly directory: string;
  readonly name: string;
  readonly dependencies: string[];
}

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const IGNORED_DIRECTORIES = new Set(["node_modules", "dist", "build"]);
/** Files larger than this are videos and other things that aren't edited. */
const MAX_FILE_SIZE = 5_000_000;

export function isSourceFile(file: string): boolean {
  return SOURCE_FILE.test(file);
}

/** Works out which files belong to a presentation, and which belong to libraries that it uses. */
export class SourceFiles {
  /** The presentation's directory, without any links */
  readonly root: string;
  private readonly repository: string | null;

  constructor(root: string) {
    this.root = realpathSync(root);
    this.repository = findDirectoryWith(this.root, ".git");
  }

  /** Returns the name of the library that a file is in, or null if it's in the presentation. */
  getLibraryName(file: string): string | null {
    if (contains(this.root, file)) {
      return null;
    }
    const directory = findDirectoryWith(path.dirname(file), "package.json");
    return (directory && readPackage(directory)?.name) ?? path.basename(path.dirname(file));
  }

  /** Whether a file can be changed, or made if it doesn't exist yet, by the same rules. */
  canCreateOrEdit(file: string): boolean {
    if (existsSync(file)) {
      return this.isEditable(file);
    }
    // Goes by the closest folder that exists, and what's in the rest of the path
    let directory = path.dirname(file);
    while (!existsSync(directory) && path.dirname(directory) !== directory) {
      directory = path.dirname(directory);
    }
    const rest = path.relative(directory, file).split(path.sep);
    return (
      !rest.some((part) => part === "node_modules" || part === ".git" || part === "..") &&
      this.isEditable(directory)
    );
  }

  /** Whether a file is part of the presentation or something that it uses, so it can be shown. */
  isReadable(file: string): boolean {
    const realFile = realpathSync(file);
    return (
      contains(this.root, file) ||
      contains(this.root, realFile) ||
      this.isEditable(file) ||
      this.getLibraries().some(({ directory }) => contains(directory, realFile))
    );
  }

  /**
   * Whether a file can be changed. Libraries can only be changed if they're in the same repository
   * as the presentation, so that its history has every change that's been made.
   */
  isEditable(file: string): boolean {
    if (!existsSync(file)) {
      return false;
    }
    const realFile = realpathSync(file);
    const parts = realFile.split(path.sep);
    if (parts.includes("node_modules") || parts.includes(".git")) {
      return false;
    }
    return (
      contains(this.root, realFile) ||
      (this.repository !== null &&
        findDirectoryWith(path.dirname(realFile), ".git") === this.repository)
    );
  }

  /** Returns where the presentation's libraries are, and whether their code can be changed. */
  getLibraries(): { directory: string; isEditable: boolean }[] {
    const directories = new Set<string>();
    const addDependencies = (user: string) => {
      for (const name of readPackage(user)?.dependencies ?? []) {
        const link = findDirectoryWith(user, path.join("node_modules", name));
        const directory = link && realpathSync(path.join(link, "node_modules", name));
        const isEditable = directory && this.isEditable(path.join(directory, "package.json"));
        if (directory && (name === "presenter" || isEditable) && !directories.has(directory)) {
          directories.add(directory);
          addDependencies(directory);
        }
      }
    };
    addDependencies(this.root);
    return [...directories].map((directory) => ({
      directory,
      isEditable: this.isEditable(path.join(directory, "package.json")),
    }));
  }

  /** Returns what's in all of the files in some directories, apart from very large ones. */
  readAll(directories: string[]): Map<string, Buffer> {
    const files = directories
      .flatMap((directory) => findFiles(directory))
      .filter((file) => statSync(file).size <= MAX_FILE_SIZE);
    return new Map(files.map((file) => [file, readFileSync(file)]));
  }

  /** Returns the packages that use something from a library, including through other parts of it. */
  getUsers(file: string, name: string): string[] {
    const directory = findDirectoryWith(path.dirname(file), "package.json");
    const library = directory && readPackage(directory);
    if (!library || this.repository === null) {
      return [];
    }

    const pattern = createNamePattern(getDependentNames(library.directory, name));
    return findPackages(this.repository)
      .filter(({ dependencies }) => dependencies.includes(library.name))
      .filter((user) =>
        findSourceFiles(user.directory).some((sourceFile) => {
          const code = readFileSync(sourceFile, "utf8");
          const isImported = code.includes(`"${library.name}`) || code.includes(`'${library.name}`);
          return isImported && pattern.test(code);
        }),
      )
      .map((user) => path.basename(user.directory))
      .sort();
  }
}

/** Returns a name along with the names of everything in a library that uses it. */
function getDependentNames(directory: string, name: string): Set<string> {
  const declarations = findSourceFiles(directory).flatMap((file) => {
    const code = readFileSync(file, "utf8");
    try {
      return parseSource(code, file).program.body.map((statement) => ({
        names: getDeclaredNames(statement),
        code: code.slice(statement.start ?? 0, statement.end ?? 0),
      }));
    } catch {
      return [];
    }
  });

  const names = new Set([name]);
  let size = 0;
  while (names.size > size) {
    size = names.size;
    const pattern = createNamePattern(names);
    for (const declaration of declarations) {
      if (pattern.test(declaration.code)) {
        declaration.names.forEach((declaredName) => names.add(declaredName));
      }
    }
  }
  return names;
}

function createNamePattern(names: Set<string>): RegExp {
  const escapedNames = [...names].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?<![\\w$])(${escapedNames.join("|")})(?![\\w$])`);
}

function findPackages(directory: string): Package[] {
  const ownPackage = readPackage(directory);
  return [
    ...(ownPackage === null ? [] : [ownPackage]),
    ...getSubdirectories(directory).flatMap(findPackages),
  ];
}

function findSourceFiles(directory: string): string[] {
  return findFiles(directory).filter(isSourceFile);
}

function findFiles(directory: string): string[] {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ name }) => path.join(directory, name));
  return [...files, ...getSubdirectories(directory).flatMap(findFiles)];
}

function getSubdirectories(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && !entry.name.startsWith(".") && !IGNORED_DIRECTORIES.has(entry.name),
    )
    .map(({ name }) => path.join(directory, name));
}

function readPackage(directory: string): Package | null {
  try {
    const contents = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8")) as {
      name?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return {
      directory,
      name: contents.name ?? path.basename(directory),
      dependencies: Object.keys({ ...contents.dependencies, ...contents.devDependencies }),
    };
  } catch {
    return null;
  }
}

/** Returns the closest directory, starting with the one given, that contains something. */
function findDirectoryWith(directory: string, name: string): string | null {
  if (existsSync(path.join(directory, name))) {
    return directory;
  }
  const parent = path.dirname(directory);
  return parent === directory ? null : findDirectoryWith(parent, name);
}

function contains(directory: string, file: string): boolean {
  const relativePath = path.relative(directory, file);
  return !relativePath.startsWith("..") && !path.isAbsolute(relativePath);
}
