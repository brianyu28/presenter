// Builds the live audience, remote and admin pages into single HTML files, which relays serve.
// Used by vite.config.ts for `virtual:presenter-live-pages`, and runnable on its own to preview the
// pages: `node scripts/buildLivePages.mjs <output folder>`.

import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import process from "process";
import { fileURLToPath } from "url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
export const LIVE_PAGES = ["audience", "remote", "admin"];
export const LIVE_PAGES_DIRECTORY = join(ROOT, "src/live/pages");

/** Returns each page's HTML, with its script and styles inlined. */
export async function buildLivePages() {
  const pages = {};
  for (const name of LIVE_PAGES) {
    pages[name] = await buildPage(name);
  }
  return pages;
}

async function buildPage(name) {
  const directory = join(LIVE_PAGES_DIRECTORY, name);
  const result = await build({
    entryPoints: [join(directory, "main.ts")],
    bundle: true,
    write: false,
    format: "iife",
    minify: true,
    target: "es2019",
    charset: "utf8",
    outdir: "out",
    logLevel: "silent",
  });
  const script = result.outputFiles.find((file) => file.path.endsWith(".js"))?.text ?? "";
  const style = result.outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "";
  const template = readFileSync(join(directory, "index.html"), "utf8");
  return template
    .replace("<!-- style -->", () => `<style>${style.replace(/<\/style/gi, "<\\/style")}</style>`)
    .replace(
      "<!-- script -->",
      () => `<script>${script.replace(/<\/script/gi, "<\\/script")}</script>`,
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const output = resolve(process.argv[2] ?? "live-pages");
  mkdirSync(output, { recursive: true });
  // Not top-level await, since vite.config.ts imports this and may be bundled as CommonJS
  buildLivePages().then((pages) => {
    for (const [name, html] of Object.entries(pages)) {
      writeFileSync(join(output, `${name}.html`), html);
      console.log(`${name}.html: ${(html.length / 1024).toFixed(1)} KB`);
    }
  });
}
