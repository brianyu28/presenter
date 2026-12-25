import { existsSync } from "fs";
import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";
import type { Plugin } from "vite" with { "resolution-mode": "import" };

import { ExportConfig } from "../types/ExportConfig";
import { Project, Vite, ViteConfig } from "./types";

const CONFIG_PATHS = ["ts", "mts", "js", "mjs"].map((extension) => `presenter.config.${extension}`);
export const PRESENTATION_PATH = "src/presentation.ts";

/**
 * Loads a project's presentation with Vite, so that it can import the same things in an export as it
 * can in the browser. Close the project's server once finished with it.
 */
export async function loadProject(root: string): Promise<Project> {
  const vite = await loadVite(root);
  const viteConfig: ViteConfig = {
    root,
    appType: "custom",
    logLevel: "warn",
    // Libraries may have their own copy of Presenter.js
    resolve: { dedupe: ["presenter"] },
  };
  const server = await vite.createServer({
    ...viteConfig,
    plugins: [importFilesByPath()],
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, watch: null, ws: false },
  });

  try {
    const configPath = CONFIG_PATHS.find((file) => existsSync(path.join(root, file))) ?? null;
    const config: ExportConfig =
      configPath === null ? {} : ((await server.ssrLoadModule(`/${configPath}`))["default"] ?? {});

    if (config.presentation === undefined && !existsSync(path.join(root, PRESENTATION_PATH))) {
      throw new Error(
        `Could not find ${PRESENTATION_PATH}. Run this command from a presentation's directory, ` +
          "or set `presentation` in presenter.config.ts.",
      );
    }
    const presentation = await (config.presentation ??
      (await server.ssrLoadModule(`/${PRESENTATION_PATH}`))["presentation"]);
    if (presentation === undefined) {
      throw new Error(
        `${PRESENTATION_PATH} doesn't export a \`presentation\`. Export one, or set ` +
          "`presentation` in presenter.config.ts.",
      );
    }

    const publicDirectory = server.config.publicDir || root;
    return { root, config, configPath, presentation, publicDirectory, vite, viteConfig, server };
  } catch (error) {
    await server.close();
    throw error;
  }
}

/**
 * Makes an imported file, like an image, a `file:` URL to where it is on disk. Vite would make it an
 * address on a server, which an export doesn't have.
 */
function importFilesByPath(): Plugin {
  let isAsset: (file: string) => boolean = () => false;
  return {
    name: "presenter-import-files",
    enforce: "pre",
    configResolved: (config) => {
      isAsset = config.assetsInclude;
    },
    load: (id) => {
      const file = id.replace(/\?url$/, "");
      // Files in the public directory have an id that isn't their path, and are found by address
      return isAsset(file) && existsSync(file)
        ? `export default ${JSON.stringify(pathToFileURL(file).href)};`
        : null;
    },
  };
}

async function loadVite(root: string): Promise<Vite> {
  let vitePath: string;
  try {
    vitePath = createRequire(path.join(root, "package.json")).resolve("vite");
  } catch (cause) {
    throw new Error("Vite needs to be installed in your presentation.", { cause });
  }
  // Older versions of Node.js load Vite's CommonJS build, which warns that it's deprecated unless
  // this is set, and only has its functions on the default export
  process.env["VITE_CJS_IGNORE_WARNING"] = "true";
  const module: Vite & { readonly default?: Vite } = await import(
    /* @vite-ignore */ pathToFileURL(vitePath).href
  );
  return module.default?.createServer === undefined ? module : module.default;
}
