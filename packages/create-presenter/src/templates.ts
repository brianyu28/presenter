import * as fs from "fs";
import * as path from "path";

const TEMPLATE_FILES = import.meta.glob("./templates/**/*", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Files that npm and git would treat differently if a template used their actual name. */
const FILENAMES: Record<string, string> = { gitignore: ".gitignore" };

/** Creates a project from a template, replacing each `{{ name }}` with the matching parameter. */
export function writeTemplate(
  templateName: "lib" | "presentation",
  projectDirectory: string,
  params: Record<string, string>,
): void {
  const prefix = `./templates/${templateName}/`;

  for (const [templatePath, template] of Object.entries(TEMPLATE_FILES)) {
    if (!templatePath.startsWith(prefix)) {
      continue;
    }

    const { dir, base } = path.parse(templatePath.slice(prefix.length));
    const directory = path.join(projectDirectory, dir);
    const content = template.replace(
      /{{\s*(\w+)\s*}}/g,
      (placeholder, name) => params[name] ?? placeholder,
    );
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, FILENAMES[base] ?? base), content);
  }
}
