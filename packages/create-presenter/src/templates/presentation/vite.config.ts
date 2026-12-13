import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    // Use the same copy of Presenter.js in libraries that are linked from another directory
    dedupe: ["presenter"],
  },
  server: {
    port: 8080,
  },
});
