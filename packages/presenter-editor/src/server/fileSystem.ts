import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import path from "path";

/** What's in a package's package.json, as far as the editor needs to know. */
export interface PackageJson {
  readonly name?: string;
  readonly version?: string;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
}

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
/** Folders of generated or installed files, which aren't part of a presentation's own files. */
const IGNORED_DIRECTORIES = new Set(["node_modules", "dist", "build"]);

/** Whether a file has code in it, by its extension. */
export function isCodeFile(file: string): boolean {
  return SOURCE_FILE.test(file);
}

/**
 * Whether a file is in a directory, or is the directory itself. Works on Windows too, where paths
 * can be on different drives, and with names like `..config` that only look like they go up.
 */
export function contains(directory: string, file: string): boolean {
  const relativePath = path.relative(directory, file);
  return (
    relativePath === "" ||
    (!path.isAbsolute(relativePath) &&
      relativePath !== ".." &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !relativePath.startsWith("../"))
  );
}

/** Returns a path in the form that node uses on this system, which Vite's ids aren't on Windows. */
export function normalizePath(file: string): string {
  return path.resolve(file);
}

/**
 * Returns the files in a directory and the directories in it, other than hidden ones and ones with
 * generated or installed files, up to a limit.
 */
export function findFiles(directory: string, limit = Infinity): string[] {
  const files: string[] = [];
  const visit = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (files.length >= limit) {
        return;
      }
      const file = path.join(current, entry.name);
      if (entry.isFile()) {
        files.push(file);
      } else if (entry.isDirectory() && !isIgnoredDirectory(entry.name)) {
        visit(file);
      }
    }
  };
  visit(directory);
  return files;
}

/** Returns the directories in a directory that `findFiles` looks in. */
export function getSubdirectories(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !isIgnoredDirectory(entry.name))
    .map(({ name }) => path.join(directory, name));
}

function isIgnoredDirectory(name: string): boolean {
  return name.startsWith(".") || IGNORED_DIRECTORIES.has(name);
}

/** Returns what's in a directory's package.json, or null if it doesn't have one that can be read. */
export function readPackageJson(directory: string): PackageJson | null {
  try {
    return JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8")) as PackageJson;
  } catch {
    return null;
  }
}

/** Returns the closest directory, starting with the one given, that contains something. */
export function findDirectoryWith(directory: string, name: string): string | null {
  if (existsSync(path.join(directory, name))) {
    return directory;
  }
  const parent = path.dirname(directory);
  return parent === directory ? null : findDirectoryWith(parent, name);
}

/**
 * Returns where a package that a directory's code uses is installed. In a workspace, that can be
 * in a `node_modules` folder above the directory, which every package in the workspace shares.
 */
export function findInstalledPackage(directory: string, name: string): string | null {
  const location = path.join("node_modules", name);
  const owner = findDirectoryWith(directory, location);
  return owner && path.join(owner, location);
}

/** Returns when a file last changed, or null if it doesn't exist. */
export function getModifiedTime(file: string): number | null {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}
