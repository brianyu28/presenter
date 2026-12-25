import * as fs from "fs";
import * as path from "path";

const TEMPLATE_FILES = import.meta.glob("./templates/**/*", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Files that npm, git, or Prettier would treat differently if a template used their actual name. */
const FILENAMES: Record<string, string> = {
  "dev.vars": ".dev.vars",
  dockerignore: ".dockerignore",
  env: ".env",
  gitignore: ".gitignore",
  prettierignore: ".prettierignore",
  prettierrc: ".prettierrc",
};

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies"] as const;

export interface PackageJson {
  [field: string]: unknown;
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

/** Adds files from a template, replacing each `{{ name }}` with the matching parameter. */
export function writeTemplate(
  templateName:
    | "lib"
    | "lib-built"
    | "lib-source"
    | "presentation"
    | "presentation-markdown"
    | "presentation-starter"
    | "prettier"
    | "relay-cloudflare"
    | "relay-docker"
    | "workspace",
  projectDirectory: string,
  params: Record<string, string> = {},
): void {
  const prefix = `./templates/${templateName}/`;

  for (const [templatePath, template] of Object.entries(TEMPLATE_FILES)) {
    if (templatePath.startsWith(prefix)) {
      writeFile(
        projectDirectory,
        templatePath.slice(prefix.length),
        replaceParams(template, params, templatePath),
      );
    }
  }
}

/** Returns one file from the templates, such as `tsconfig.json`. */
export function readTemplate(templatePath: string): string {
  const template = TEMPLATE_FILES[`./templates/${templatePath}`];
  if (template === undefined) {
    throw new Error(`There's no template file ${templatePath}.`);
  }
  return template;
}

/**
 * Adds every file in a directory in the same way as a template, replacing any existing files. A
 * package.json is combined with the project's own instead, so it only needs what it changes.
 */
export function copyTemplate(
  templateDirectory: string,
  projectDirectory: string,
  params: Record<string, string>,
): void {
  for (const entry of fs.readdirSync(templateDirectory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === ".DS_Store") {
      continue;
    }
    const filePath = path.join(entry.parentPath, entry.name);
    const relativePath = path.relative(templateDirectory, filePath);
    const content = fs.readFileSync(filePath);
    if (relativePath === "package.json") {
      const starter = JSON.parse(
        replaceParams(content.toString(), params, relativePath),
      ) as PackageJson;
      updatePackage(projectDirectory, (projectPackage) => mergePackage(projectPackage, starter));
      continue;
    }
    // Only text has parameters to replace, and other files such as images contain null bytes
    const isText = !content.includes(0);
    writeFile(
      projectDirectory,
      relativePath,
      isText ? replaceParams(content.toString(), params, relativePath) : content,
    );
  }
}

export function readPackage(directory: string): PackageJson {
  return JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8")) as PackageJson;
}

/** Changes a project's package.json, keeping its dependencies in order as package managers do. */
export function updatePackage(
  directory: string,
  update: (projectPackage: PackageJson) => void,
): void {
  const projectPackage = readPackage(directory);
  update(projectPackage);
  for (const field of DEPENDENCY_FIELDS) {
    const dependencies = projectPackage[field];
    if (dependencies !== undefined) {
      projectPackage[field] = Object.fromEntries(
        Object.entries(dependencies).sort(([a], [b]) => (a < b ? -1 : 1)),
      );
    }
  }
  fs.writeFileSync(
    path.join(directory, "package.json"),
    `${JSON.stringify(projectPackage, null, 2)}\n`,
  );
}

/** A string that changes whenever a project's dependencies do, to tell if they need installing. */
export function getDependencyKey(directory: string): string {
  const projectPackage = readPackage(directory);
  return JSON.stringify(DEPENDENCY_FIELDS.map((field) => projectPackage[field]));
}

/** Adds one package.json to another, combining fields like `scripts` that have entries. */
function mergePackage(projectPackage: PackageJson, starter: PackageJson): void {
  for (const [field, value] of Object.entries(starter)) {
    const current = projectPackage[field];
    projectPackage[field] = isRecord(value) && isRecord(current) ? { ...current, ...value } : value;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function writeFile(
  projectDirectory: string,
  filePath: string,
  content: string | Buffer,
): void {
  const { dir, base } = path.parse(filePath);
  const directory = path.join(projectDirectory, dir);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, FILENAMES[base] ?? base), content);
}

/**
 * Replaces each `{{ name }}` in a file with the matching parameter, written so that the kind of file
 * reads it as the same text: escaped for HTML, or for a double-quoted string in code and JSON.
 */
function replaceParams(template: string, params: Record<string, string>, filePath: string): string {
  const extension = path.extname(filePath).toLowerCase();
  const escape = /^\.html?$/.test(extension)
    ? escapeHtml
    : /^\.([cm]?[jt]sx?|jsonc?)$/.test(extension)
      ? (text: string) => JSON.stringify(text).slice(1, -1)
      : (text: string) => text;
  return template.replace(/{{\s*(\w+)\s*}}/g, (placeholder, name) => {
    const value = params[name];
    return value === undefined ? placeholder : escape(value);
  });
}

function escapeHtml(text: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
  };
  return text.replace(/[&<>"]/g, (character) => entities[character] ?? character);
}
