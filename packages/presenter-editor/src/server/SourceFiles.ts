import { existsSync, readFileSync, realpathSync, statSync } from "fs";
import path from "path";

import { findHiddenProtectedFiles, isProtected, PROTECTED_FILES } from "./agents/protectedFiles";
import { parseSource } from "./ast";
import {
  contains,
  findDirectoryWith,
  findFiles,
  findInstalledPackage,
  getSubdirectories,
  isCodeFile,
  readPackageJson,
} from "./fileSystem";
import { getDeclaredNames } from "./scopes";

interface Package {
  readonly directory: string;
  readonly name: string;
  readonly dependencies: string[];
}

/** Files larger than this are videos and other things that aren't edited. */
const MAX_FILE_SIZE = 5_000_000;

/** The files in some directories, with how large ones are, as a size and a time */
export interface Snapshot {
  readonly contents: Map<string, Buffer>;
  readonly large: Map<string, string>;
}

/** What's protected inside the directories of a presentation, where tools don't look for settings */
const NESTED_PROTECTED_FILES = PROTECTED_FILES.filter((pattern) => pattern !== "*.config.*");

/** Works out which files belong to a presentation, and which belong to libraries that it uses. */
export class SourceFiles {
  /** The presentation's directory, without any links */
  readonly root: string;
  private readonly repository: string | null;
  /** What's known about files, which only changes if they're moved, so it's worked out once */
  private readonly libraryNames = new Map<string, string | null>();
  private readonly editableFiles = new Map<string, boolean>();

  constructor(root: string) {
    this.root = realpathSync(root);
    this.repository = findDirectoryWith(this.root, ".git");
  }

  /** Returns the name of the library that a file is in, or null if it's in the presentation. */
  getLibraryName(file: string): string | null {
    let name = this.libraryNames.get(file);
    if (name === undefined) {
      const directory = contains(this.root, file)
        ? null
        : findDirectoryWith(path.dirname(file), "package.json");
      name = contains(this.root, file)
        ? null
        : ((directory && readPackage(directory)?.name) ?? path.basename(path.dirname(file)));
      this.libraryNames.set(file, name);
    }
    return name;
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

  /**
   * Whether a file is one that the editor leaves alone, like a settings file that runs as code when
   * a tool loads it. Nothing that the presentation's own code could ask for should change one.
   */
  isProtected(file: string): boolean {
    // A link is what it leads to, which is what changing it would change
    const location = existsSync(file) ? realpathSync(file) : file;
    if (!contains(this.root, location)) {
      return isProtected(location);
    }
    const relativePath = path.relative(this.root, location);
    // Tools only load settings like vite.config.ts from the top of the presentation's directory.
    // Further in, a name like that is one of the presentation's own files.
    return isProtected(
      relativePath,
      relativePath.includes(path.sep) ? NESTED_PROTECTED_FILES : PROTECTED_FILES,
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
    const known = this.editableFiles.get(file);
    if (known !== undefined) {
      return known;
    }
    // A file that doesn't exist yet could be made later
    if (!existsSync(file)) {
      return false;
    }
    const isEditable = this.checkEditable(file);
    this.editableFiles.set(file, isEditable);
    return isEditable;
  }

  private checkEditable(file: string): boolean {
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
        const link = findInstalledPackage(user, name);
        const directory = link && realpathSync(link);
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

  /**
   * Returns what's in all of the files in some directories, apart from very large ones, which only
   * have their size and when they changed, so that whether they change can be told.
   */
  takeSnapshot(directories: string[]): Snapshot {
    const contents = new Map<string, Buffer>();
    const large = new Map<string, string>();
    // Settings in hidden directories are included, to tell whether they change
    const files = directories.flatMap((directory) => [
      ...findFiles(directory),
      ...findHiddenProtectedFiles(directory),
    ]);
    for (const file of new Set(files)) {
      // A file that can't be read, or that's gone by now, is left out
      try {
        const { mtimeMs, size } = statSync(file);
        if (size <= MAX_FILE_SIZE) {
          contents.set(file, readFileSync(file));
        } else {
          large.set(file, `${size} ${mtimeMs}`);
        }
      } catch {
        continue;
      }
    }
    return { contents, large };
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
  return findFiles(directory).filter(isCodeFile);
}

function readPackage(directory: string): Package | null {
  const contents = readPackageJson(directory);
  return (
    contents && {
      directory,
      name: contents.name ?? path.basename(directory),
      dependencies: Object.keys({ ...contents.dependencies, ...contents.devDependencies }),
    }
  );
}
