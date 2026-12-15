import * as fs from "fs";
import * as path from "path";

const TEMPLATE_FILES = import.meta.glob("./templates/**/*", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Files that npm, git, or Prettier would treat differently if a template used their actual name. */
const FILENAMES: Record<string, string> = {
  gitignore: ".gitignore",
  prettierignore: ".prettierignore",
  prettierrc: ".prettierrc",
};

/** Adds files from a template, replacing each `{{ name }}` with the matching parameter. */
export function writeTemplate(
  templateName:
    "lib" | "lib-built" | "lib-source" | "presentation" | "presentation-starter" | "prettier",
  projectDirectory: string,
  params: Record<string, string> = {},
): void {
  const prefix = `./templates/${templateName}/`;

  for (const [templatePath, template] of Object.entries(TEMPLATE_FILES)) {
    if (templatePath.startsWith(prefix)) {
      writeFile(
        projectDirectory,
        templatePath.slice(prefix.length),
        replaceParams(template, params),
      );
    }
  }
}

/** Adds every file in a directory in the same way as a template, replacing any existing files. */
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
    const content = fs.readFileSync(filePath);
    // Only text has parameters to replace, and other files such as images contain null bytes
    const isText = !content.includes(0);
    writeFile(
      projectDirectory,
      path.relative(templateDirectory, filePath),
      isText ? replaceParams(content.toString(), params) : content,
    );
  }
}

function writeFile(projectDirectory: string, filePath: string, content: string | Buffer): void {
  const { dir, base } = path.parse(filePath);
  const directory = path.join(projectDirectory, dir);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, FILENAMES[base] ?? base), content);
}

function replaceParams(template: string, params: Record<string, string>): string {
  return template.replace(/{{\s*(\w+)\s*}}/g, (placeholder, name) => params[name] ?? placeholder);
}
