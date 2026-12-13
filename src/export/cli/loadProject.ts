import { existsSync } from "fs";
import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";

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
    // Images need to be included in the code, since there won't be a server to load them from
    build: { assetsInlineLimit: () => true },
    // Libraries may have their own copy of Presenter.js
    resolve: { dedupe: ["presenter"] },
  };
  const server = await vite.createServer({
    ...viteConfig,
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

async function loadVite(root: string): Promise<Vite> {
  let vitePath: string;
  try {
    vitePath = createRequire(path.join(root, "package.json")).resolve("vite");
  } catch (cause) {
    throw new Error("Exporting requires Vite to be installed in your presentation.", { cause });
  }
  return import(/* @vite-ignore */ pathToFileURL(vitePath).href);
}
