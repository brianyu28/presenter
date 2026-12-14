import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";

type Prettier = {
  check(code: string, options: object): Promise<boolean>;
  format(code: string, options: object): Promise<string>;
  resolveConfig(file: string, options: object): Promise<object | null>;
};

/** Formats code with a presentation's own version of Prettier, if it has one. */
export class Formatter {
  private prettier: Promise<Prettier | null> | null = null;

  constructor(private readonly root: string) {}

  /** Formats code that's been edited, as long as it was formatted to begin with or it's new. */
  async format(file: string, before: string | null, after: string): Promise<string> {
    this.prettier ??= loadPrettier(this.root);
    const prettier = await this.prettier;
    if (prettier === null) {
      return after;
    }
    try {
      const config = await prettier.resolveConfig(file, { editorconfig: true, useCache: false });
      const options = { ...config, filepath: file };
      return before === null || (await prettier.check(before, options))
        ? await prettier.format(after, options)
        : after;
    } catch {
      return after;
    }
  }
}

async function loadPrettier(root: string): Promise<Prettier | null> {
  try {
    const prettierPath = createRequire(path.join(root, "package.json")).resolve("prettier");
    const module = await import(/* @vite-ignore */ pathToFileURL(prettierPath).href);
    return module.default ?? module;
  } catch {
    return null;
  }
}
