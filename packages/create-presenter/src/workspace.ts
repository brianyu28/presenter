import * as fs from "fs";
import * as path from "path";

import { readPackage, updatePackage } from "./templates";

/** A directory of packages that are installed together, like a presentation and its library. */
export interface Workspace {
  readonly root: string;
  /** Packages whose versions are set once for the whole workspace, in its catalog. */
  readonly catalog: readonly string[];
}

/** pnpm only runs the install scripts of packages that are allowed to have them. */
export const PNPM_ALLOW_BUILDS = "allowBuilds:\n  esbuild: true\n  skia-canvas: true\n";

/**
 * Returns the workspace that a directory is one of the packages of, or null if it isn't in one.
 * The directory doesn't need to have been created yet.
 */
export function findWorkspace(directory: string): Workspace | null {
  for (let root = path.dirname(directory); root !== path.dirname(root); root = path.dirname(root)) {
    const config = readWorkspaceConfig(root);
    if (config !== null) {
      const relativePath = path.relative(root, directory).replaceAll("\\", "/");
      return matchesPackages(relativePath, config.packages)
        ? { root, catalog: config.catalog }
        : null;
    }
  }
  return null;
}

/** Writes the files that make a directory a workspace, sharing these versions in a catalog. */
export function writeWorkspaceConfig(
  packageManager: string,
  directory: string,
  catalog: Record<string, string>,
): void {
  const packages = ["*"];
  if (packageManager === "pnpm") {
    const entries = Object.entries(catalog).map(([name, version]) => {
      const key = /^[\w.-]+$/.test(name) ? name : JSON.stringify(name);
      return `  ${key}: ${JSON.stringify(version)}\n`;
    });
    const yaml = `packages:\n  - "*"\n\ncatalog:\n${entries.join("")}\n${PNPM_ALLOW_BUILDS}`;
    fs.writeFileSync(path.join(directory, "pnpm-workspace.yaml"), yaml);
  }
  updatePackage(directory, (rootPackage) => {
    // Bun reads a catalog from package.json too. npm has none, and Yarn's needs Yarn 4.10, so with
    // those, each package has its own versions
    if (packageManager === "bun") {
      rootPackage["workspaces"] = { packages, catalog };
    } else if (packageManager !== "pnpm") {
      rootPackage["workspaces"] = packages;
    }
  });
}

/** Uses the workspace's catalog for any of a project's dependencies that are in it. */
export function useCatalog(directory: string, workspace: Workspace | null): void {
  if (workspace === null || workspace.catalog.length === 0) {
    return;
  }
  updatePackage(directory, (projectPackage) => {
    for (const field of ["dependencies", "devDependencies", "peerDependencies"] as const) {
      for (const name of Object.keys(projectPackage[field] ?? {})) {
        if (workspace.catalog.includes(name)) {
          projectPackage[field]![name] = "catalog:";
        }
      }
    }
  });
}

function readWorkspaceConfig(root: string): { packages: string[]; catalog: string[] } | null {
  const pnpmPath = path.join(root, "pnpm-workspace.yaml");
  if (fs.existsSync(pnpmPath)) {
    const yaml = fs.readFileSync(pnpmPath, "utf8");
    return {
      packages: readYamlEntries(yaml, "packages"),
      catalog: readYamlEntries(yaml, "catalog"),
    };
  }
  if (!fs.existsSync(path.join(root, "package.json"))) {
    return null;
  }
  const { workspaces, catalog } = readPackage(root) as {
    workspaces?: string[] | { packages?: string[]; catalog?: Record<string, string> };
    catalog?: Record<string, string>;
  };
  if (workspaces === undefined) {
    return null;
  }
  return Array.isArray(workspaces)
    ? { packages: workspaces, catalog: Object.keys(catalog ?? {}) }
    : {
        packages: workspaces.packages ?? [],
        catalog: Object.keys(workspaces.catalog ?? catalog ?? {}),
      };
}

/**
 * Returns the list items, or the keys, under one of a YAML file's top-level keys. That's all that's
 * needed from pnpm-workspace.yaml, so this doesn't read anything else.
 */
function readYamlEntries(yaml: string, key: string): string[] {
  const block = new RegExp(`^${key}:[ \\t]*\\n((?:[ \\t]+.*\\n?|[ \\t]*(?:#.*)?\\n)*)`, "m").exec(
    yaml,
  )?.[1];
  return [...(block ?? "").matchAll(/^[ \t]+(?:-[ \t]*)?(["']?)([^"'#\s:]+)\1/gm)].map(
    (match) => match[2]!,
  );
}

/** Whether a package's path matches a workspace's patterns, such as `*` or `packages/**`. */
function matchesPackages(relativePath: string, patterns: string[]): boolean {
  const matches = (pattern: string) => globToRegExp(pattern).test(relativePath);
  return (
    patterns.some((pattern) => !pattern.startsWith("!") && matches(pattern)) &&
    !patterns.some((pattern) => pattern.startsWith("!") && matches(pattern.slice(1)))
  );
}

function globToRegExp(glob: string): RegExp {
  // Brackets are left as they are, since they mean the same in both
  const escape = (text: string) => text.replace(/[.+?^${}()|\\]/g, "\\$&");
  const source = glob
    .replace(/^\.\//, "")
    .replace(/\/$/, "")
    .split("**")
    .map((part) => part.split("*").map(escape).join("[^/]*"))
    .join(".*");
  return new RegExp(`^${source}$`);
}
