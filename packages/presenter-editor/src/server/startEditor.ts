import { existsSync, readFileSync } from "fs";
import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";
import type { ViteDevServer } from "vite";

import { EDITOR_PATH } from "../shared/protocol";
import { EditorError } from "./EditorError";
import { editorPlugin } from "./editorPlugin";

/** The first version of Presenter.js that tells the editor enough about what it's drawing. */
const MINIMUM_VERSION = "0.11";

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
  const packagePath = path.join(root, "node_modules/presenter/package.json");
  if (!existsSync(packagePath)) {
    return null;
  }
  const { version } = JSON.parse(readFileSync(packagePath, "utf8")) as { version: string };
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

/**
 * Compares two versions by their major and minor numbers. Changes in a patch release don't
 * affect the editor.
 */
function compareReleases(a: string, b: string): number {
  const [aMajor = 0, aMinor = 0] = a.split(".").map(Number);
  const [bMajor = 0, bMinor = 0] = b.split(".").map(Number);
  return aMajor - bMajor || aMinor - bMinor;
}

async function loadVite(root: string): Promise<typeof import("vite")> {
  let vitePath: string;
  try {
    vitePath = createRequire(path.join(root, "package.json")).resolve("vite");
  } catch (cause) {
    throw new EditorError("The editor requires Vite to be installed in your presentation.", {
      cause,
    });
  }
  return import(/* @vite-ignore */ pathToFileURL(vitePath).href);
}
