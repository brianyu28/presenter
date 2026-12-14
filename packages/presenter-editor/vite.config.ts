import { builtinModules } from "module";
import { defineConfig } from "vite";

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
