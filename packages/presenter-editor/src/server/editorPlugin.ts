import { randomUUID } from "crypto";
import { existsSync, readFileSync } from "fs";
import type { IncomingMessage, ServerResponse } from "http";
import path from "path";
import { fileURLToPath } from "url";
import type { Plugin } from "vite";

import { AGENT_PATH, AgentRequest, Api, EDITOR_PATH, TOKEN_HEADER } from "../shared/protocol";
import { AgentRunner, getFileChange } from "./agents/AgentRunner";
import { AnimationEditor } from "./AnimationEditor";
import { ComponentCatalog } from "./ComponentCatalog";
import { ConversationStore } from "./ConversationStore";
import { DeckTools } from "./DeckTools";
import { EditorError, StaleCodeError } from "./EditorError";
import { parseSource } from "./ast";
import { inspectSite } from "./inspectSite";
import { SettingsStore } from "./SettingsStore";
import { SlideCode } from "./SlideCode";
import { SlideEditor } from "./SlideEditor";
import { SourceEditor } from "./SourceEditor";
import { isSourceFile as isCodeFile, SourceFiles } from "./SourceFiles";
import { SourceModules } from "./SourceModules";
import { traceProperties } from "./traceProperties";

const ASSETS: Record<string, string> = {
  "client.css": "text/css",
  "client.js": "text/javascript",
  "runtime.js": "text/javascript",
};
/** Large enough for images */
const MAX_REQUEST_LENGTH = 50_000_000;

/** A Vite plugin that traces a presentation's code as it's loaded, and serves its editor. */
export function editorPlugin(root: string): Plugin {
  const assetsDirectory = path.dirname(fileURLToPath(import.meta.url));
  // Other websites could otherwise send requests that edit files
  const token = randomUUID();

  const files = new SourceFiles(root);
  const modules = new SourceModules();
  const editor = new SourceEditor(modules, files);
  const catalog = new ComponentCatalog(files);
  const slideCode = new SlideCode(modules, files, editor);
  const slideEditor = new SlideEditor(modules, files, slideCode, catalog);
  const animationEditor = new AnimationEditor(modules, slideCode, catalog);
  const settings = new SettingsStore(files.root);
  const agentRunner = new AgentRunner(files, editor, settings);
  const conversationStore = new ConversationStore(files.root);
  const deckTools = new DeckTools(files, editor);
  const api: Api = {
    inspect: ({ sites }) => sites.map((site) => inspectSite(modules, files, site)),
    trace: ({ requests }) => requests.map((request) => traceProperties(modules, files, request)),
    getUsers: ({ module, name }) => {
      const file = modules.getModule(module)?.file;
      return file === undefined ? [] : files.getUsers(file, name);
    },
    edit: ({ changes, isAmending }) => editor.edit(changes, isAmending),
    replaceEdit: ({ changes }) => editor.replaceEdit(changes),
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    getHistory: () => editor.getHistory(),

    getComponents: () =>
      catalog.getComponents().map(({ description, id, kind, library, name }) => ({
        description,
        id,
        kind,
        library,
        name,
      })),
    getComponentCalls: (request) => slideEditor.getComponentCalls(request),
    setOption: (request) => slideEditor.setOption(request),
    addObject: (request) => slideEditor.addObject(request),
    addImage: (request) => slideEditor.addImage(request),
    duplicateObjects: (request) => slideEditor.duplicateObjects(request),
    copyObjects: (request) => slideEditor.copyObjects(request),
    pasteObjects: (request) => slideEditor.pasteObjects(request),
    addSlide: (request) => slideEditor.addSlide(request),
    duplicateSlide: (request) => slideEditor.duplicateSlide(request),
    removeItems: (request) => slideEditor.removeItems(request),
    moveItem: (request) => slideEditor.moveItem(request),
    groupItems: (request) => slideEditor.groupItems(request),
    ungroupItem: (request) => slideEditor.ungroupItem(request),
    getGroupOptions: (request) => slideEditor.getGroupOptions(request),
    getItemName: (request) => slideEditor.getItemName(request),
    renameItem: (request) => slideEditor.renameItem(request),

    getAnimationMethods: (request) => animationEditor.getAnimationMethods(request),
    addAnimation: (request) => animationEditor.addAnimation(request),
    moveAnimation: (request) => animationEditor.moveAnimation(request),
    removeAnimation: (request) => animationEditor.removeAnimation(request),
    setAnimationOption: (request) => animationEditor.setAnimationOption(request),

    getSettings: () => settings.getFiles(),
    changeSettings: ({ changes, scope }) => settings.change(scope, changes),

    readCode: ({ file }) => {
      const realFile = path.resolve(files.root, file);
      if (!isCodeFile(realFile) || !existsSync(realFile) || !files.isReadable(realFile)) {
        throw new EditorError("That file can't be shown here.");
      }
      return {
        file: realFile,
        displayPath: path.relative(files.root, realFile),
        code: readFileSync(realFile, "utf8"),
        isEditable: files.isEditable(realFile),
      };
    },
    saveCode: ({ before, code, file }) => {
      if (!isCodeFile(file) || !files.isEditable(file)) {
        throw new EditorError("This file can't be changed here.");
      }
      try {
        parseSource(code, file);
      } catch (error) {
        const { loc, message } = error as { loc?: { line: number }; message: string };
        return {
          history: null,
          error: message.replace(/ \(\d+:\d+\)$/, ""),
          line: loc?.line ?? null,
        };
      }
      return { history: editor.saveTypedCode(file, before, code), error: null };
    },
    getImages: () => deckTools.getImages(),
    getTheme: () => deckTools.getTheme(),
    setThemeValue: ({ file, text, value }) => deckTools.setThemeValue(file, value, text),
    exportDeck: async ({ kind }) => ({ file: await deckTools.export(kind) }),
    revealFile: ({ file }) => {
      deckTools.reveal(file);
      return null;
    },
    getAgents: () => agentRunner.getAgents(),
    setApiKey: async ({ key, provider }) => {
      await agentRunner.keys.set(provider, key);
      return null;
    },
    removeApiKey: async ({ provider }) => {
      await agentRunner.keys.remove(provider);
      return null;
    },
    stopAgent: () => {
      agentRunner.stop();
      return null;
    },
    revertChanges: ({ changes }) => {
      const fileChanges = changes.map((change) => getFileChange(files.root, change));
      // Only files that the editor could have changed in the first place can be put back
      const outside = fileChanges.find(({ file }) => !files.canCreateOrEdit(file));
      if (outside !== undefined) {
        throw new EditorError(`${path.basename(outside.file)} can't be changed here.`);
      }
      return editor.revert(fileChanges);
    },
    getConversations: () => conversationStore.getAll(),
    saveConversation: ({ conversation }) => {
      conversationStore.save(conversation);
      return null;
    },
    deleteConversation: ({ id }) => {
      const deleted = conversationStore.delete(id);
      if (deleted?.reference) {
        agentRunner.forget(deleted.agent, deleted.reference.id);
      }
      return null;
    },
  };

  return {
    name: "presenter-editor",
    enforce: "pre",

    async transform(code, id) {
      // Positions need to match the file, which they won't if something else has changed the code
      if (
        !isSourceFile(id) ||
        !path.isAbsolute(id) ||
        !existsSync(id) ||
        readFileSync(id, "utf8") !== code
      ) {
        return null;
      }
      try {
        return await modules.instrument(
          id,
          code,
          files.getLibraryName(id) === null,
          async (source) => {
            const importedId = (await this.resolve(source, id))?.id;
            return importedId !== undefined && isSourceFile(importedId) ? importedId : null;
          },
        );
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
          if (name === AGENT_PATH) {
            void handleAgentRequest(agentRunner, request, response);
          } else {
            void handleApiRequest(api, name.slice("api/".length), request, response);
          }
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
    const handler = api[method as keyof Api] as (body: unknown) => unknown;
    const result = await handler(JSON.parse(await readBody(request)));
    send(response, 200, "application/json", JSON.stringify(result));
  } catch (error) {
    if (!(error instanceof EditorError)) {
      console.error(error);
    }
    const message = error instanceof Error ? error.message : String(error);
    const isStale = error instanceof StaleCodeError;
    send(response, 400, "application/json", JSON.stringify({ error: message, isStale }));
  }
}

/** Responds with a line of JSON for each thing that an agent does, as it happens. */
async function handleAgentRequest(
  agentRunner: AgentRunner,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const agentRequest = JSON.parse(await readBody(request)) as AgentRequest;
    // There's nobody to see what it does if the editor is closed
    response.on("close", () => {
      if (!response.writableEnded) {
        agentRunner.stop();
      }
    });
    await agentRunner.run(agentRequest, (event) => {
      if (response.destroyed) {
        return;
      }
      if (!response.headersSent) {
        response.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
        });
      }
      response.write(`${JSON.stringify(event)}\n`);
    });
    response.end();
  } catch (error) {
    if (!(error instanceof EditorError)) {
      console.error(error);
    }
    const message = error instanceof Error ? error.message : String(error);
    if (response.headersSent) {
      response.end();
    } else {
      send(response, 400, "application/json", JSON.stringify({ error: message }));
    }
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

function isSourceFile(id: string): boolean {
  return /\.[cm]?[jt]sx?$/.test(id) && !id.includes("/node_modules/");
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
