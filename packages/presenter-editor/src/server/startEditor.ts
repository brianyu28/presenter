import { existsSync, readFileSync } from "fs";
import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";
import type { ViteDevServer } from "vite";

import { EDITOR_PATH } from "../shared/protocol";
import { EditorError } from "./EditorError";
import { editorPlugin } from "./editorPlugin";

/** The first version of Presenter.js that tells the editor enough about what it's drawing. */
const MINIMUM_VERSION = [0, 11] as const;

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

  checkPresenterVersion(root);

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

function checkPresenterVersion(root: string): void {
  const packagePath = path.join(root, "node_modules/presenter/package.json");
  if (!existsSync(packagePath)) {
    return;
  }
  const { version } = JSON.parse(readFileSync(packagePath, "utf8")) as { version: string };
  const [major = 0, minor = 0] = version.split(".").map(Number);
  const [minimumMajor, minimumMinor] = MINIMUM_VERSION;
  if (major < minimumMajor || (major === minimumMajor && minor < minimumMinor)) {
    throw new EditorError(
      `The editor requires Presenter.js ${MINIMUM_VERSION.join(".")} or later, but this ` +
        `presentation uses ${version}.`,
    );
  }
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
