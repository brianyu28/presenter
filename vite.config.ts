import { builtinModules } from "module";
import dts from "unplugin-dts/vite";
import { defineConfig } from "vite";

export default defineConfig({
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
        cli: "src/export/cli/cli.ts",
      },
      formats: ["es", "cjs"],
      fileName: (format, entryName) => `${entryName}.${format === "es" ? "mjs" : "js"}`,
    },
    minify: false,
    rollupOptions: {
      // Other dependencies are small, so they're included in the build
      external: [...builtinModules, "pptxgenjs", "skia-canvas", /^three(\/|$)/, /^@mathjax\//],
    },
  },
  plugins: [dts({ entryRoot: "src", include: ["src"], exclude: ["**/*.test.ts"] })],
});
