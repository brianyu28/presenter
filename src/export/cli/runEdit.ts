import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";

const EDITOR_PACKAGE = "presenter-editor";

const MISSING_EDITOR = `The editor is a package of its own, so presentations don't need it unless they're edited.
Install it in this project, then run this again:

  npm install --save-dev ${EDITOR_PACKAGE}

Or run it without installing it:

  npx ${EDITOR_PACKAGE}`;

/** Opens the editor for a presentation, using the copy of it that the project has installed. */
export async function runEdit(args: string[]): Promise<void> {
  // The editor comes from the presentation's project, which can be given first
  const [first] = args;
  const directory = first !== undefined && !first.startsWith("-") ? first : ".";
  const require = createRequire(path.join(path.resolve(directory), "package.json"));
  let entry: string;
  try {
    entry = require.resolve(EDITOR_PACKAGE);
  } catch {
    throw new Error(MISSING_EDITOR);
  }
  const editor = (await import(pathToFileURL(entry).href)) as {
    runEditor?: (args: string[]) => Promise<void>;
  };
  if (editor.runEditor === undefined) {
    throw new Error(`This version of ${EDITOR_PACKAGE} can't be opened with presenter edit.`);
  }
  await editor.runEditor(args);
}
