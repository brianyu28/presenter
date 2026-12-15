import { readdirSync } from "fs";
import path from "path";

import { PROJECT_SETTINGS_FILE } from "../SettingsStore";

/**
 * Files that agents can't change, as patterns like a `.gitignore`'s, where a name without a slash
 * matches anywhere. They're anything that runs code outside of an agent's sandbox without anybody
 * choosing to run it, like the settings that Vite and Prettier load, which the editor uses itself.
 */
export const PROTECTED_FILES = [
  ".git/**",
  "node_modules/**",
  "package.json",
  // Like vite.config.ts, prettier.config.mjs, and postcss.config.js
  "*.config.*",
  // Like .prettierrc, .prettierrc.json, and .npmrc
  ".*rc",
  ".*rc.*",
  ".editorconfig",
  ".vscode/**",
  PROJECT_SETTINGS_FILE,
];

/**
 * Whether a path from a directory that an agent can change is protected. Letters are compared
 * without their case, since most computers' files are found that way.
 */
export function isProtected(relativePath: string, patterns = PROTECTED_FILES): boolean {
  const normalized = relativePath.split(path.sep).join("/");
  return patterns.some((pattern) => toExpression(pattern).test(normalized));
}

function toExpression(pattern: string): RegExp {
  const glob = pattern
    .replace(/^\//, "")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\0")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\0/g, ".*");
  // A name without a slash matches anywhere, and so does anything inside a protected directory
  return pattern.includes("/") && !pattern.endsWith("/**")
    ? new RegExp(`^${glob}$`, "i")
    : new RegExp(`(^|/)${glob}$`, "i");
}

/** Makes a pattern where a name without a slash matches anywhere into one that says so. */
export function getAnywherePattern(pattern: string): string {
  return pattern.includes("/") && !pattern.endsWith("/**") ? pattern : `**/${pattern}`;
}

/** Returns the directory that a pattern like `node_modules/**` protects everything in, if it does. */
export function getProtectedDirectory(pattern: string): string | null {
  const directory = /^([^*?[\]]+)\/\*\*$/.exec(pattern)?.[1];
  return directory ?? null;
}

/**
 * Lists a directory and the ones inside it, up to a limit, leaving out protected ones like
 * `node_modules`, along with links, which could lead anywhere.
 */
export function listDirectories(root: string, patterns = PROTECTED_FILES, limit = 500): string[] {
  const directories = [root];
  for (let index = 0; index < directories.length && directories.length < limit; index++) {
    const directory = directories[index]!;
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const child = path.join(directory, entry.name);
      // Everything in a protected directory is protected, which a file in it shows
      if (
        entry.isDirectory() &&
        !isProtected(path.join(path.relative(root, child), "file"), patterns)
      ) {
        directories.push(child);
      }
    }
  }
  return directories.slice(0, limit);
}
