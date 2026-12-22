import { readFileSync } from "fs";
import { builtinModules } from "module";
import { join } from "path";
import dts from "unplugin-dts/vite";
import { fileURLToPath } from "url";
import { defineConfig, Plugin } from "vite";

import { buildLivePages, LIVE_PAGES, LIVE_PAGES_DIRECTORY } from "./scripts/buildLivePages.mjs";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig({
  // Relays show which version they run on their admin page
  define: { __PRESENTER_VERSION__: JSON.stringify(version) },
  // Its version for browsers, which Vite would choose, only throws an error
  resolve: {
    alias: { ws: fileURLToPath(new URL("node_modules/ws/wrapper.mjs", import.meta.url)) },
  },
  build: {
    lib: {
      entry: {
        presenter: "src/index.ts",
        export: "src/export/index.ts",
        "export-browser": "src/export/browser.ts",
        "export-page": "src/export/page.ts",
        "3d": "src/3d/index.ts",
        equation: "src/equation/index.ts",
        markdown: "src/markdown/index.ts",
        live: "src/live/index.ts",
        relay: "src/live/relay/index.ts",
        "relay-cloudflare": "src/live/relay/cloudflare/index.ts",
        vite: "src/vite/index.ts",
        cli: "src/export/cli/cli.ts",
      },
      // Node can load these with `require` too
      formats: ["es"],
      fileName: (_, entryName) => `${entryName}.mjs`,
    },
    minify: false,
    // Leaves alone where ws looks for faster native versions of its own code, which it can do without
    commonjsOptions: { ignore: ["bufferutil", "utf-8-validate"] },
    rollupOptions: {
      // Other dependencies are small, so they're included in the build
      external: [
        ...builtinModules,
        "pptxgenjs",
        "skia-canvas",
        "vite",
        "cloudflare:workers",
        /^three(\/|$)/,
        /^@mathjax\//,
      ],
    },
  },
  plugins: [
    livePages(),
    dts({
      entryRoot: "src",
      include: ["src"],
      exclude: ["**/*.test.ts", "src/live/pages/**"],
      aliasesExclude: ["ws"],
    }),
  ],
});

/** Builds the live pages into `virtual:presenter-live-pages`, for relays to serve. */
function livePages(): Plugin {
  const id = "virtual:presenter-live-pages";
  return {
    name: "presenter-live-pages",
    resolveId: (source) => (source === id ? `\0${id}` : null),
    async load(source) {
      if (source !== `\0${id}`) {
        return null;
      }
      for (const page of LIVE_PAGES) {
        this.addWatchFile(join(LIVE_PAGES_DIRECTORY, page, "main.ts"));
      }
      return `export default ${JSON.stringify(await buildLivePages())};`;
    },
  };
}
