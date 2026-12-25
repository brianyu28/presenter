import { randomUUID } from "crypto";
import { existsSync, readFileSync } from "fs";
import type { IncomingMessage, ServerResponse } from "http";
import path from "path";
import { fileURLToPath } from "url";
import type { Plugin } from "vite";

import {
  AGENT_PATH,
  AgentRequest,
  Api,
  EDITOR_PATH,
  FEATURE_PACKAGES,
  LIBRARY_MODULE,
  LIBRARY_MODULE_URL,
  THREE_MODULE,
  TOKEN_HEADER,
  UPLOAD_PATH,
} from "../shared/protocol";
import { AgentRunner, getFileChange } from "./agents/AgentRunner";
import { answerMcpMessage } from "./agents/pictureTool";
import { AnimationEditor } from "./AnimationEditor";
import { ComponentCatalog } from "./ComponentCatalog";
import { ConversationStore } from "./ConversationStore";
import { DeckTools } from "./DeckTools";
import { EditorError, StaleCodeError } from "./EditorError";
import { parseSource } from "./ast";
import { inspectSite } from "./inspectSite";
import { PRESENTER } from "./presenterApi";
import { SettingsStore } from "./SettingsStore";
import { SlideCode } from "./SlideCode";
import { SlideEditor } from "./SlideEditor";
import { SourceEditor } from "./SourceEditor";
import { Duplicator } from "./Duplicator";
import { isCodeFile } from "./fileSystem";
import { ListEditor } from "./ListEditor";
import { OptionEditor } from "./OptionEditor";
import { PublicFiles } from "./PublicFiles";
import { SlideFiles } from "./SlideFiles";
import { SourceFiles } from "./SourceFiles";
import { SourceModules } from "./SourceModules";
import { ThreeEditor } from "./ThreeEditor";
import { traceProperties } from "./traceProperties";
import { EDITOR_VERSION, readPresenterVersion } from "./versions";

/** Where agents find the editor's MCP server, which draws slides for them */
const MCP_PATH = "mcp";
const ASSETS: Record<string, string> = {
  "client.css": "text/css",
  "client.js": "text/javascript",
  "runtime.js": "text/javascript",
};
/** Large enough for pictures of slides, and images attached to messages for agents */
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
  const slideCode = new SlideCode(modules, files, editor, catalog);
  const slideFiles = new SlideFiles(modules, files, catalog);
  const publicFiles = new PublicFiles(files.root);
  const slideEditor = new SlideEditor(
    slideCode,
    catalog,
    slideFiles,
    new Duplicator(modules),
    publicFiles,
  );
  const listEditor = new ListEditor(modules, slideCode, slideFiles);
  const optionEditor = new OptionEditor(slideCode, catalog, publicFiles, modules);
  const threeEditor = new ThreeEditor(slideCode, slideEditor, publicFiles);
  const animationEditor = new AnimationEditor(modules, slideCode, catalog);
  const settings = new SettingsStore(files.root);
  const agentRunner = new AgentRunner(files, editor, settings);
  const conversationStore = new ConversationStore(files.root);
  const deckTools = new DeckTools(files, editor);
  /** Whether Vite has to start again once a response is sent, to use packages it didn't have */
  let shouldRestart = false;
  /** Finishes once every agent that was asked for changes is done */
  let agentRequests: Promise<unknown> = Promise.resolve();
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
    getComponentCalls: (request) => optionEditor.getComponentCalls(request),
    findSlideCall: ({ calls }) => ({ site: slideCode.findSlideCall(calls) }),
    setOption: (request) => optionEditor.setOption(request),
    setSoundtrack: (request) => optionEditor.setSoundtrack(request),
    addModelNode: (request) => threeEditor.addModelNode(request),
    addObject: (request) => slideEditor.addObject(request),
    addImage: (request) => slideEditor.addImage(request),
    addSceneWithModel: (request) => threeEditor.addSceneWithModel(request),
    addModelToScene: (request) => threeEditor.addModelToScene(request),
    duplicateObjects: (request) => slideEditor.duplicateObjects(request),
    copyObjects: (request) => slideEditor.copyObjects(request),
    pasteObjects: (request) => slideEditor.pasteObjects(request),
    addSlide: (request) => slideEditor.addSlide(request),
    duplicateSlide: (request) => slideEditor.duplicateSlide(request),
    removeItems: (request) => listEditor.removeItems(request),
    moveItem: (request) => listEditor.moveItem(request),
    moveItems: (request) => listEditor.moveItems(request),
    groupItems: (request) => listEditor.groupItems(request),
    ungroupItem: (request) => listEditor.ungroupItem(request),
    getGroupOptions: (request) => listEditor.getGroupOptions(request),
    getItemName: (request) => listEditor.getItemName(request),
    renameItem: (request) => listEditor.renameItem(request),

    getAnimationMethods: (request) => animationEditor.getAnimationMethods(request),
    addAnimation: (request) => animationEditor.addAnimation(request),
    moveAnimation: (request) => animationEditor.moveAnimation(request),
    removeAnimations: (request) => animationEditor.removeAnimations(request),
    setAnimationOption: (request) => animationEditor.setAnimationOption(request),
    setContentInterpolator: (request) => animationEditor.setContentInterpolator(request),

    getSettings: () => settings.getFiles(),
    getVersions: () => ({ editor: EDITOR_VERSION, presenter: readPresenterVersion(files.root) }),
    changeSettings: ({ changes, scope }) =>
      scope === "project"
        ? agentRunner.changeSettingsFiles(() => settings.change(scope, changes))
        : settings.change(scope, changes),

    readCode: ({ file }) => {
      const realFile = path.resolve(files.root, file);
      if (!isCodeFile(realFile) || !existsSync(realFile) || !files.isReadable(realFile)) {
        throw new EditorError("That file can't be shown here.");
      }
      return {
        file: realFile,
        displayPath: path.relative(files.root, realFile),
        code: readFileSync(realFile, "utf8"),
        isEditable: files.isEditable(realFile) && !files.isProtected(realFile),
      };
    },
    saveCode: ({ before, code, file: savedFile }) => {
      const file = path.resolve(files.root, savedFile);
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
    getModels: () => deckTools.getModels(),
    getTheme: () => deckTools.getTheme(),
    setThemeValue: ({ file, text, value }) => deckTools.setThemeValue(file, value, text),
    exportDeck: ({ kind }) => deckTools.export(kind),
    installPackages: async ({ packages }) => {
      await agentRunner.changeSettingsFiles(() => deckTools.installPackages(packages));
      // Vite prepared Presenter.js's equations and 3D without their packages, and only prepares them
      // again when it starts
      shouldRestart ||= Object.values(FEATURE_PACKAGES).some((names) =>
        names.some((name) => packages.includes(name)),
      );
      return null;
    },
    getMissingPackages: ({ feature }) => deckTools.getMissingPackages(feature),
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
    bringBackChanges: ({ changes }) => agentRunner.bringBack(changes),
    getConversations: () => conversationStore.getAll(),
    saveConversation: ({ conversation }) => {
      conversationStore.save(conversation);
      return null;
    },
    submitPicture: (picture) => {
      agentRunner.pictures.receive(picture);
      return null;
    },
    deleteConversation: ({ id }) => {
      conversationStore.delete(id);
      return null;
    },
  };

  return {
    name: "presenter-editor",
    enforce: "pre",

    // Prepared up front, so that adding the first 3D model doesn't make Vite prepare it and reload
    config: () => ({ optimizeDeps: { include: ["presenter/3d"] } }),

    resolveId: (id) => ([THREE_MODULE, LIBRARY_MODULE].includes(id) ? `\0${id}` : null),

    async load(id) {
      if (id === `\0${THREE_MODULE}`) {
        // Importing Presenter.js 3D lets the editor use the presentation's own copy of it
        return 'export * from "presenter/3d";';
      }
      if (id === `\0${LIBRARY_MODULE}`) {
        // Vite would show an error over a presentation that only has Presenter.js through a library
        const library = await this.resolve(PRESENTER.package, path.join(files.root, "index.html"));
        return library === null
          ? "export {};"
          : 'import * as library from "presenter";\nwindow.__presenterEditor.library = library;';
      }
      return null;
    },

    async transform(code, id) {
      // Positions need to match the file, which they won't if something else has changed the code
      if (
        !isTracedFile(id) ||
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
            return importedId !== undefined && isTracedFile(importedId) ? importedId : null;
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
        // Modules run in order, so this one is ready by the time that the presentation is
        {
          tag: "script",
          attrs: { type: "module", src: LIBRARY_MODULE_URL },
          injectTo: "head-prepend",
        },
      ],
    },

    configureServer(server) {
      // Vite restarts when its settings change, which closes every connection. While an agent is
      // running, that would stop it, and load settings that are about to be put back.
      const { restart } = server;
      server.restart = async (forceOptimize) => {
        await agentRequests;
        await restart(forceOptimize);
      };
      // The components that can be added change as files are added and removed
      for (const change of ["add", "unlink", "change"] as const) {
        server.watcher.on(change, (file: string) => {
          catalog.noticeFile(file, change);
          // Pictures of slides for agents wait for changes to the presentation to load
          if ((server.moduleGraph.getModulesByFile(file)?.size ?? 0) > 0) {
            agentRunner.pictures.noticeChange();
          }
        });
      }
      server.httpServer?.on("listening", () => {
        const address = server.httpServer?.address();
        if (address !== null && typeof address === "object") {
          const host =
            address.family === "IPv6" && address.address === "::1" ? "[::1]" : "127.0.0.1";
          agentRunner.setPictureUrl(`http://${host}:${address.port}${EDITOR_PATH}${MCP_PATH}`);
        }
      });
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith(EDITOR_PATH)) {
          next();
          return;
        }
        // Requests over HTTP/2 name the host they're for in another header
        const authority = request.headers[":authority"];
        const host =
          request.headers.host ?? (typeof authority === "string" ? authority : undefined);
        if (!isLocalHost(host)) {
          send(response, 403, "text/plain", "Only available from this computer");
          return;
        }
        const name = url.pathname.slice(EDITOR_PATH.length);
        // Vite lets pages from other servers on this computer read what it serves, which mustn't
        // include the editor's page, since that has the token. Agents aren't pages, and have a
        // token of their own.
        response.removeHeader("Access-Control-Allow-Origin");
        const { origin } = request.headers;
        if (
          name !== MCP_PATH &&
          origin !== undefined &&
          (!URL.canParse(origin) || new URL(origin).host !== host)
        ) {
          send(response, 403, "text/plain", "Only available from the editor’s own page");
          return;
        }

        const contentType = ASSETS[name];
        if (name === "") {
          send(response, 200, "text/html", getEditorPage(token, server.config.base, files.root));
        } else if (contentType !== undefined) {
          send(response, 200, contentType, readFileSync(path.join(assetsDirectory, name), "utf8"));
        } else if (name === MCP_PATH) {
          void handleMcpRequest(agentRunner, request, response);
        } else if (name.startsWith("api/") && request.method === "POST") {
          if (request.headers[TOKEN_HEADER] !== token) {
            send(response, 403, "text/plain", "Not allowed");
            return;
          }
          if (name === AGENT_PATH) {
            agentRequests = Promise.all([
              agentRequests,
              handleAgentRequest(agentRunner, request, response),
            ]);
          } else if (name === UPLOAD_PATH) {
            void handleUpload(publicFiles, request, response);
          } else {
            void handleApiRequest(api, name.slice("api/".length), request, response).then(
              async () => {
                if (shouldRestart) {
                  shouldRestart = false;
                  // Restarting closes every connection
                  await waitUntilSent(response);
                  await server.restart(true);
                }
              },
            );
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

/** Saves a file's contents, which can be too large to send as JSON, for an edit to use. */
async function handleUpload(
  publicFiles: PublicFiles,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const upload = await publicFiles.receive(request);
    send(response, 200, "application/json", JSON.stringify({ upload }));
  } catch (error) {
    if (!(error instanceof EditorError)) {
      console.error(error);
    }
    const message = error instanceof Error ? error.message : String(error);
    send(response, 400, "application/json", JSON.stringify({ error: message }));
  }
}

/**
 * Answers the agent that's running when it uses the editor's MCP server, which only it can. Each
 * message gets a JSON answer, rather than a stream.
 */
async function handleMcpRequest(
  agentRunner: AgentRunner,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
  if (!agentRunner.canUsePictures(token)) {
    send(response, 403, "text/plain", "Not allowed");
    return;
  }
  if (request.method !== "POST") {
    // There's nothing to stream, which the method for waiting for messages is for
    send(response, 405, "text/plain", "Only POST is supported");
    return;
  }
  try {
    const answer = await answerMcpMessage(JSON.parse(await readBody(request)), (slide, build) =>
      agentRunner.pictures.draw(slide, build),
    );
    if (answer === null) {
      response.writeHead(202).end();
    } else {
      send(response, 200, "application/json", JSON.stringify(answer));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    send(
      response,
      400,
      "application/json",
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message } }),
    );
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
  await waitUntilSent(response);
}

/** Waits for a response that has ended to be sent, or for its connection to close. */
function waitUntilSent(response: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    if (response.writableFinished || response.destroyed) {
      resolve();
    } else {
      response.once("finish", resolve);
      response.once("close", resolve);
    }
  });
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
    // Other websites could otherwise show the editor in a frame, and get clicks on it
    "Content-Security-Policy": "frame-ancestors 'self'",
  });
  response.end(body);
}

/** Whether a file is one whose calls are traced, which is any code that isn't installed. */
function isTracedFile(id: string): boolean {
  return isCodeFile(id) && !/[/\\]node_modules[/\\]/.test(id);
}

function isLocalHost(host: string | undefined): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host ?? "");
}

function getEditorPage(token: string, base: string, root: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Presenter Editor</title>
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="${EDITOR_PATH}client.css" />
  </head>
  <body data-token="${token}" data-presentation="${encodeURI(base)}" data-root="${encodeURI(root)}">
    <script src="${EDITOR_PATH}client.js"></script>
  </body>
</html>
`;
}
