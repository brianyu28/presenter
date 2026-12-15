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
