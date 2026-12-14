import { randomUUID } from "crypto";
import { existsSync, readFileSync, realpathSync } from "fs";
import type { IncomingMessage, ServerResponse } from "http";
import path from "path";
import { fileURLToPath } from "url";
import type { Plugin } from "vite";

import { Api, EDITOR_PATH, TOKEN_HEADER } from "../shared/protocol";
import { EditorError } from "./EditorError";
import { inspectSite } from "./inspectSite";
import { SourceEditor } from "./SourceEditor";
import { SourceModules } from "./SourceModules";

const ASSETS: Record<string, string> = {
  "client.css": "text/css",
  "client.js": "text/javascript",
  "runtime.js": "text/javascript",
};
const MAX_REQUEST_LENGTH = 1_000_000;

/** A Vite plugin that traces a presentation's code as it's loaded, and serves its editor. */
export function editorPlugin(root: string): Plugin {
  const realRoot = realpathSync(root);
  const assetsDirectory = path.dirname(fileURLToPath(import.meta.url));
  // Other websites could otherwise send requests that edit files
  const token = randomUUID();

  const isEditable = (file: string) => {
    if (!existsSync(file)) {
      return false;
    }
    const relativePath = path.relative(realRoot, realpathSync(file));
    return (
      !relativePath.startsWith("..") &&
      !path.isAbsolute(relativePath) &&
      !relativePath.split(path.sep).includes("node_modules")
    );
  };
  const modules = new SourceModules();
  const editor = new SourceEditor(modules, isEditable);
  const api: Api = {
    inspect: ({ sites }) => sites.map((site) => inspectSite(modules, site, realRoot, isEditable)),
    edit: ({ changes }) => editor.edit(changes),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
  };

  return {
    name: "presenter-editor",
    enforce: "pre",

    transform(code, id) {
      const isSource = /\.[cm]?[jt]sx?$/.test(id) && !id.includes("/node_modules/");
      // Positions need to match the file, which they won't if something else has changed the code
      if (
        !isSource ||
        !path.isAbsolute(id) ||
        !existsSync(id) ||
        readFileSync(id, "utf8") !== code
      ) {
        return null;
      }
      try {
        return modules.instrument(id, code);
      } catch {
        // Vite reports syntax errors
        return null;
      }
    },

    transformIndexHtml: {
      order: "pre",
      handler: () => [
        { tag: "script", attrs: { src: `${EDITOR_PATH}runtime.js` }, injectTo: "head-prepend" },
      ],
    },

    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith(EDITOR_PATH)) {
          next();
          return;
        }
        if (!isLocalHost(request.headers.host)) {
          send(response, 403, "text/plain", "Only available from this computer");
          return;
        }

        const name = url.pathname.slice(EDITOR_PATH.length);
        const contentType = ASSETS[name];
        if (name === "") {
          send(response, 200, "text/html", getEditorPage(token, server.config.base));
        } else if (contentType !== undefined) {
          send(response, 200, contentType, readFileSync(path.join(assetsDirectory, name), "utf8"));
        } else if (name.startsWith("api/") && request.method === "POST") {
          if (request.headers[TOKEN_HEADER] !== token) {
            send(response, 403, "text/plain", "Not allowed");
            return;
          }
          void handleApiRequest(api, name.slice("api/".length), request, response);
        } else {
          send(response, 404, "text/plain", "Not found");
        }
      });
    },
  };
}

async function handleApiRequest(
  api: Api,
  method: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    if (!Object.hasOwn(api, method)) {
      throw new EditorError(`Unknown method: ${method}`);
    }
    const result = api[method as keyof Api](JSON.parse(await readBody(request)));
    send(response, 200, "application/json", JSON.stringify(result));
  } catch (error) {
    if (!(error instanceof EditorError)) {
      console.error(error);
    }
    const message = error instanceof Error ? error.message : String(error);
    send(response, 400, "application/json", JSON.stringify({ error: message }));
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = "";
  request.setEncoding("utf8");
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_REQUEST_LENGTH) {
      throw new EditorError("Request is too large");
    }
  }
  return body;
}

function send(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, {
    "Content-Type": `${contentType}; charset=utf-8`,
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function isLocalHost(host: string | undefined): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host ?? "");
}

function getEditorPage(token: string, base: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Presenter Editor</title>
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="${EDITOR_PATH}client.css" />
  </head>
  <body data-token="${token}" data-presentation="${encodeURI(base)}">
    <script src="${EDITOR_PATH}client.js"></script>
  </body>
</html>
`;
}
