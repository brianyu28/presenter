import { existsSync } from "fs";
import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";
import type { ViteDevServer } from "vite";

import { EDITOR_PATH } from "../shared/protocol";
import { EditorError } from "./EditorError";
import { editorPlugin } from "./editorPlugin";
import { compareReleases, MINIMUM_VERSION, readPresenterVersion } from "./versions";

/** The newest version of Presenter.js that the editor was built with, filled in by the build */
declare const __PRESENTER_VERSION__: string;

interface Options {
  readonly port: number;
  readonly open: boolean;
}

/** Starts a presentation's own version of Vite, with its own config, along with the editor. */
export async function startEditor(root: string, { open, port }: Options): Promise<ViteDevServer> {
  if (!existsSync(path.join(root, "index.html"))) {
    throw new EditorError(
      `Could not find index.html in ${root}. Run this command from a presentation's directory.`,
    );
  }

  const warning = checkPresenterVersion(root);
  if (warning !== null) {
    console.warn(`\n${warning}`);
  }

  const vite = await loadVite(root);
  const server = await vite.createServer({
    root,
    // Keeps the presentation's usual server from having to prepare its dependencies again
    cacheDir: path.join(root, "node_modules/.vite-presenter-editor"),
    plugins: [editorPlugin(root)],
    // Libraries may have their own copy of Presenter.js
    resolve: { dedupe: ["presenter"] },
    server: { host: "localhost", port, strictPort: false, open: open && EDITOR_PATH },
  });
  return server.listen();
}

/**
 * Stops if the presentation's Presenter.js is too old for the editor, and returns a warning if
 * it's newer than any the editor was made for, since the editor relies on how it draws objects.
 */
function checkPresenterVersion(root: string): string | null {
  const version = readPresenterVersion(root);
  if (version === null) {
    return null;
  }
  if (compareReleases(version, MINIMUM_VERSION) < 0) {
    throw new EditorError(
      `The editor requires Presenter.js ${MINIMUM_VERSION} or later, but this presentation uses ` +
        `${version}. Update the presenter package in the presentation, then try again.`,
    );
  }
  if (compareReleases(version, __PRESENTER_VERSION__) > 0) {
    return (
      `This presentation uses Presenter.js ${version}, which is newer than this version of the ` +
      `editor was made for. If something doesn't work, check for a newer version of the editor.`
    );
  }
  return null;
}

type Vite = typeof import("vite");

async function loadVite(root: string): Promise<Vite> {
  let vitePath: string;
  try {
    vitePath = createRequire(path.join(root, "package.json")).resolve("vite");
  } catch (cause) {
    throw new EditorError("The editor requires Vite to be installed in your presentation.", {
      cause,
    });
  }
  // Older versions of Node.js load Vite's CommonJS build, which warns that it's deprecated unless
  // this is set, and only has its functions on the default export
  process.env["VITE_CJS_IGNORE_WARNING"] = "true";
  const module: Vite & { readonly default?: Vite } = await import(
    /* @vite-ignore */ pathToFileURL(vitePath).href
  );
  return module.default?.createServer === undefined ? module : module.default;
}
