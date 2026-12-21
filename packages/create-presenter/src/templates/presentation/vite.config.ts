import { presenter } from "presenter/vite";
import { defineConfig } from "vite";

export default defineConfig({
  // Runs a relay on this computer for decks with `live` set, so phones can join as a remote or to
  // answer polls. Decks that aren't live start nothing.
  plugins: [presenter()],
  resolve: {
    // Use the same copy of Presenter.js in libraries that are linked from another directory
    dedupe: ["presenter"],
  },
  server: {
    port: 8080,
  },
});
