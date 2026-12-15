import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";

type Prettier = {
  check(code: string, options: object): Promise<boolean>;
  format(code: string, options: object): Promise<string>;
  resolveConfig(file: string, options: object): Promise<object | null>;
};

/** How long a file's settings are used for before they're looked up again, in milliseconds */
const CONFIG_LIFETIME = 5_000;

/** Formats code with a presentation's own version of Prettier, if it has one. */
export class Formatter {
  private prettier: Promise<Prettier | null> | null = null;
  /** Each file's settings, which are looked up again after a while in case they've changed */
  private readonly configs = new Map<string, { options: Promise<object>; time: number }>();
  /** Code that's known to be formatted, and the settings that it was formatted with */
  private readonly formatted = new Map<string, { code: string; options: string }>();

  constructor(private readonly root: string) {}

  /**
   * Formats code that's been edited, as long as it was formatted to begin with or it's new. Code
   * that this formatted itself is known to be formatted, so it doesn't have to be checked again.
   */
  async format(file: string, before: string | null, after: string): Promise<string> {
    this.prettier ??= loadPrettier(this.root);
    const prettier = await this.prettier;
    if (prettier === null) {
      return after;
    }
    try {
      const options = await this.getOptions(prettier, file);
      const optionsKey = JSON.stringify(options);
      const known = this.formatted.get(file);
      const isFormatted =
        before === null ||
        (known?.code === before && known.options === optionsKey) ||
        (await prettier.check(before, options));
      if (!isFormatted) {
        return after;
      }
      const code = await prettier.format(after, options);
      this.formatted.set(file, { code, options: optionsKey });
      return code;
    } catch {
      return after;
    }
  }

  private getOptions(prettier: Prettier, file: string): Promise<object> {
    const cached = this.configs.get(file);
    if (cached !== undefined && Date.now() - cached.time < CONFIG_LIFETIME) {
      return cached.options;
    }
    const options = prettier
      .resolveConfig(file, { editorconfig: true, useCache: false })
      .then((config) => ({ ...config, filepath: file }));
    this.configs.set(file, { options, time: Date.now() });
    // A setting that can't be read is looked up again next time
    options.catch(() => this.configs.delete(file));
    return options;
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
