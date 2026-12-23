import { readFileSync } from "fs";
import { builtinModules } from "module";
import { resolve } from "path";
import { defineConfig } from "vite";

/** The version of Presenter.js in this repository, which the editor is built and tested with */
const { version: PRESENTER_VERSION } = JSON.parse(readFileSync("../../package.json", "utf8"));
const { version: EDITOR_VERSION } = JSON.parse(readFileSync("package.json", "utf8"));

/** The parts of the editor, which are each built on their own since they run in different places. */
const ENTRIES = {
  /** Runs in Node */
  cli: { entry: "src/cli.ts", format: "es", fileName: "cli.mjs" },
  /** Runs in the presentation's page, before any of its code */
  runtime: { entry: "src/runtime/runtime.ts", format: "iife", fileName: "runtime.js" },
  /** Runs in the editor's page */
  client: { entry: "src/client/editor.ts", format: "iife", fileName: "client.js" },
} as const;

export default defineConfig(({ mode }) => {
  const { entry, format, fileName } = ENTRIES[mode as keyof typeof ENTRIES];
  return {
    // The editor has its own copy of what it uses from Presenter.js, like how animations are timed
    resolve: { alias: { presenter: resolve("../../src/index.ts") } },
    define: {
      __PRESENTER_VERSION__: JSON.stringify(PRESENTER_VERSION),
      __EDITOR_VERSION__: JSON.stringify(EDITOR_VERSION),
    },
    build: {
      emptyOutDir: mode === "cli",
      lib: {
        entry,
        formats: [format],
        name: "presenterEditor",
        fileName: () => fileName,
        cssFileName: "client",
      },
      minify: false,
      target: mode === "cli" ? "node20" : "es2022",
      rollupOptions: {
        external:
          mode === "cli"
            ? [...builtinModules, ...builtinModules.map((name) => `node:${name}`)]
            : [],
      },
    },
  };
});
