import { builtinModules } from "module";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    lib: {
      entry: "src/index.ts",
      formats: ["cjs"],
      fileName: () => "index.js",
    },
    outDir: "dist",
    target: "node20",
    rollupOptions: {
      external: builtinModules,
      output: {
        banner: "#!/usr/bin/env node",
      },
    },
  },
});
