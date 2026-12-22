import { presenter } from "presenter/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [presenter({ markdown: { theme: "./src/theme.ts" } })],
  resolve: {
    dedupe: ["presenter"],
  },
  server: {
    port: 8080,
  },
});
