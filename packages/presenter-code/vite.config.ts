import dts from "unplugin-dts/vite";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    lib: {
      entry: { index: "src/index.ts", shiki: "src/shiki.ts" },
      formats: ["es"],
      fileName: (_, entryName) => `${entryName}.mjs`,
    },
    minify: false,
    target: "es2022",
    rollupOptions: {
      external: [/^presenter(\/|$)/, /^shiki(\/|$)/],
    },
  },
  plugins: [
    dts({
      entryRoot: "src",
      include: ["src"],
      exclude: ["**/*.test.ts"],
      // Types come from the presentation's own copy of Presenter.js, not this repository's
      aliasesExclude: ["presenter"],
      // Its source is checked along with this package's
      compilerOptions: { rootDir: "../.." },
    }),
  ],
});
