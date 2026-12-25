import type { ChildProcess } from "child_process";
import { randomUUID } from "crypto";
import { mkdtemp, rm } from "fs/promises";
import type { IncomingMessage } from "http";
import { tmpdir } from "os";
import path from "path";

import { PRESENTATION_PATH } from "./loadProject";
import { ExportStopped, removeOnQuit, spawnHelper, whenStopped } from "./stopping";
import { BrowserTask, Project } from "./types";

const SCRIPT_ID = "virtual:presenter-export";

/** Longest time to wait for the page to load in the browser, in milliseconds. */
const LOAD_TIMEOUT = 60_000;

/**
 * Longest time to wait for the browser to send something once the page has loaded, in
 * milliseconds. A page that has crashed sends nothing more, though the browser stays open. Only
 * the browser's own time counts, to draw its next image, and not the time taken to save or encode
 * the ones it has sent.
 */
const RESPONSE_TIMEOUT = 300_000;

interface Options {
  readonly browserPath: string;
  readonly task: BrowserTask;
  /** Called with each image, along with a name that identifies it. */
  readonly onImage: (name: string, image: Buffer) => Promise<void>;
  /** Called for an image that's the same as an earlier one, which is named by `source`. */
  readonly onRepeat?: (name: string, source: string) => Promise<void>;
}

/**
 * Renders images in a browser that runs in the background. The browser loads the presentation from
 * a temporary Vite server, and sends each image back to it.
 */
export async function renderInBrowser(
  { root, configPath, vite, viteConfig }: Project,
  { browserPath, task, onImage, onRepeat }: Options,
): Promise<void> {
  // The path can't be guessed, so that other web pages can't send images
  const pagePath = `/presenter-export-${randomUUID()}`;
  const { promise: isFinished, resolve: finish, reject: fail } = createDeferred();
  const loadTimeout = setTimeout(
    () => fail(new Error("The presentation took too long to load in the browser.")),
    LOAD_TIMEOUT,
  );
  let isLoaded = false;
  let handlingCount = 0;
  let responseTimeout: NodeJS.Timeout | undefined;
  const waitForResponse = () => {
    responseTimeout = setTimeout(
      () => fail(new Error("The browser stopped responding before the export finished.")),
      RESPONSE_TIMEOUT,
    );
  };

  const handleMessage = async (type: string, name: string, source: string, body: Buffer) => {
    switch (type) {
      case "loaded":
        clearTimeout(loadTimeout);
        isLoaded = true;
        break;
      case "image":
        await onImage(name, body);
        break;
      case "repeat":
        if (onRepeat === undefined) {
          throw new Error("Received a repeated image without a way to save it.");
        }
        await onRepeat(name, source);
        break;
      case "finished":
        finish();
        break;
      case "failed":
        fail(new Error(body.toString()));
        break;
      case "log":
        // Warnings and errors in the browser, like a 3D model that couldn't be loaded
        // The progress line is cleared first, and is shown again below it on the next frame
        process.stderr.write(`${process.stderr.isTTY ? "\r\x1b[2K" : ""}${body.toString()}\n`);
        break;
    }
  };

  const server = await vite.createServer({
    ...viteConfig,
    // Where the presentation will be hosted doesn't matter here
    base: "/",
    // Keep this separate from the cache of a server that's already running
    cacheDir: path.join(root, "node_modules/.vite-presenter-export"),
    optimizeDeps: {
      entries: [configPath ?? PRESENTATION_PATH, PRESENTATION_PATH],
      include: ["presenter", "presenter/3d", "presenter/export/page"],
    },
    server: { host: "127.0.0.1", port: 0, strictPort: false, open: false, watch: null },
    plugins: [
      {
        name: "presenter-export",
        resolveId: (id) => (id === SCRIPT_ID ? id : null),
        load: (id) => (id === SCRIPT_ID ? getScript(configPath, pagePath, task) : null),
        configureServer: ({ middlewares, transformIndexHtml }) => {
          middlewares.use(pagePath, async (request, response, next) => {
            try {
              const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
              if (request.method === "POST") {
                clearTimeout(responseTimeout);
                handlingCount++;
                try {
                  const body = await readBody(request);
                  await handleMessage(
                    pathname.slice(1),
                    searchParams.get("name") ?? "",
                    searchParams.get("source") ?? "",
                    body,
                  );
                } finally {
                  // The browser is waited for again once everything it has sent is dealt with
                  if (--handlingCount === 0 && isLoaded) {
                    waitForResponse();
                  }
                }
                response.end();
                return;
              }
              response.setHeader("Content-Type", "text/html");
              response.end(await transformIndexHtml(pagePath, getPage(pagePath)));
            } catch (error) {
              fail(error);
              // Images that come in after the export is stopped are turned away without an error
              if (error instanceof ExportStopped) {
                response.statusCode = 503;
                response.end();
              } else {
                next(error);
              }
            }
          });
        },
      },
    ],
  });

  const profileDirectory = await mkdtemp(path.join(tmpdir(), "presenter-export-"));
  const stopRemovingOnQuit = removeOnQuit(profileDirectory);
  let browser: ChildProcess | null = null;
  // Ctrl-C stops waiting for images, and the browser is closed once the one it's on is saved
  const stopped = whenStopped();
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (typeof address !== "object" || address === null) {
      throw new Error("Could not start a server for the browser.");
    }

    browser = spawnHelper(
      browserPath,
      [
        "--headless=new",
        `--user-data-dir=${profileDirectory}`,
        "--remote-debugging-port=0",
        "--no-first-run",
        "--no-default-browser-check",
        "--mute-audio",
        // Lets the page free the images it has sent, which otherwise pile up (see page.ts)
        "--js-flags=--expose-gc",
        // Draw 3D scenes on computers without a GPU
        "--enable-unsafe-swiftshader",
        `http://127.0.0.1:${address.port}${pagePath}`,
      ],
      { stdio: "ignore" },
    );
    browser.on("error", (cause) => fail(new Error(`Could not start ${browserPath}`, { cause })));
    browser.on("exit", () => fail(new Error("The browser closed before the export finished.")));
    await Promise.race([isFinished, stopped.promise]);
  } finally {
    stopped.dispose();
    clearTimeout(loadTimeout);
    isLoaded = false;
    clearTimeout(responseTimeout);
    await closeBrowser(browser);
    await server.close();
    // The export is done, so a profile that can't be removed yet, like one the browser still has
    // open, is left for the system to clean up
    await rm(profileDirectory, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    stopRemovingOnQuit();
  }
}

/** The page reports errors that happen before its script starts, such as a failed import. */
function getPage(pagePath: string): string {
  return `<!doctype html>
<html>
  <body>
    <script>
      addEventListener("error", ({ message }) => {
        if (message) {
          fetch("${pagePath}/failed", { method: "POST", body: message });
        }
      });
    </script>
    <script
      type="module"
      src="/@id/${SCRIPT_ID}"
      onerror="fetch('${pagePath}/failed', { method: 'POST', body: 'The presentation could not be loaded in the browser. Look above for what went wrong.' })"
    ></script>
  </body>
</html>`;
}

function getScript(configPath: string | null, pagePath: string, task: BrowserTask): string {
  return `import { renderPage } from "presenter/export/page";
${configPath === null ? "const config = {};" : `import config from "/${configPath}";`}

renderPage({
  config,
  loadPresentation: async () =>
    config.presentation ?? (await import("/${PRESENTATION_PATH}")).presentation,
  pagePath: ${JSON.stringify(pagePath)},
  task: ${JSON.stringify(task)},
});`;
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function closeBrowser(browser: ChildProcess | null): Promise<void> {
  if (browser === null || browser.pid === undefined) {
    return;
  }
  // A browser that was killed has a signal instead of an exit code
  if (browser.exitCode !== null || browser.signalCode !== null) {
    return;
  }
  const hasExited = new Promise((resolve) => browser.once("exit", resolve));
  browser.kill();
  await hasExited;
}

function createDeferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  // Errors are handled once the promise is awaited, which may be after it's rejected
  promise.catch(() => {});
  return { promise, resolve, reject };
}
