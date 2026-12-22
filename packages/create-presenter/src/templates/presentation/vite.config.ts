import { presenter } from "presenter/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [presenter()],
  resolve: {
    dedupe: ["presenter"],
  },
  server: {
    port: 8080,
  },
});
