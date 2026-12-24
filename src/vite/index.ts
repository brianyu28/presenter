import { randomBytes } from "crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { IncomingMessage, ServerResponse } from "http";
import { join, resolve } from "path";
import { loadEnv, Plugin, ResolvedConfig } from "vite";

import {
  INJECTED_LIVE_CONFIG_KEY,
  InjectedLiveConfig,
  LiveConnection,
} from "../live/client/LiveOptions";
import { RelayServer, startRelayServer } from "../live/node/startRelayServer";
import { startTunnel, Tunnel } from "../live/node/startTunnel";
import { LiveCredential } from "../live/protocol/messages";
import { parseDuration } from "../live/relay/parseDuration";
import { ADMIN_API_PATH } from "../live/relay/routes";
import {
  MARKDOWN_ERROR_EVENT,
  PresenterMarkdownOptions,
  transformMarkdownSlides,
} from "./markdownSlides";

export interface PresenterPluginOptions {
  /** Where presentations that set `live` on their renderer connect while developing. */
  readonly live?: PresenterLiveOptions;
  /** How Markdown files that are imported become slides, or `false` to leave them alone. */
  readonly markdown?: PresenterMarkdownOptions | false;
}

export interface PresenterLiveOptions {
  /**
   * A hosted relay's address, like `"https://live.example.com"`, for presentations with
   * `live: true` instead of a relay on this computer. Built presentations use it too. Defaults to
   * `PRESENTER_LIVE_URL`.
   */
  readonly url?: string;
  /** The port for the relay on this computer. The next free port is used if it's taken. */
  readonly port?: number;
  /**
   * Opens a tunnel when the relay on this computer starts, so that phones on other networks can
   * join. Needs `cloudflared`. Defaults to `PRESENTER_TUNNEL`.
   */
  readonly tunnel?: boolean;
  /**
   * How long the relay on this computer keeps responses after the presenter last left, like `"30d"`
   * or `"12h"`, or `"never"`. Defaults to `"30d"`.
   */
  readonly expireAfter?: string;
}

export type { LiveConnection, PresenterMarkdownOptions };

const DEFAULT_RELAY_PORT = 8787;
const API_PATH = "/__presenter/live";
const DATA_DIRECTORY = ".presenter";
/** What Vite never serves by default, which setting `server.fs.deny` would otherwise replace. */
const DEFAULT_DENIED_FILES = [".env", ".env.*", "*.{crt,pem}", "**/.git/**"];

/**
 * Presenter.js's Vite plugin. It turns Markdown files that are imported into lists of slides. While
 * developing, it runs a relay on this computer for live presentations, but only once one with
 * `live` set asks for it, so presentations that aren't live start nothing.
 */
export function presenter(options: PresenterPluginOptions = {}): Plugin {
  const { live: liveOptions = {}, markdown: markdownOptions = {} } = options;
  let config: ResolvedConfig | null = null;
  let env: Record<string, string> = {};
  let relay: Promise<RelayServer> | null = null;
  let tunnel: Promise<Tunnel> | null = null;

  // Exports and the editor draw presentations without going live
  const isLiveOff = () => process.env.PRESENTER_LIVE === "off";
  const hostedUrl = () => liveOptions.url ?? (env.PRESENTER_LIVE_URL || null);
  // Styled like Vite's own lines, with a blank line to set them apart
  const log = (message: string, isError: boolean = false) =>
    config?.logger[isError ? "error" : "info"](`\n  ${bold("Live")}: ${message}`);

  const startRelay = (): Promise<RelayServer> => {
    relay ??= (async () => {
      const root = config!.root;
      const started = await startRelayServer({
        port: liveOptions.port ?? DEFAULT_RELAY_PORT,
        secret: getLocalRelaySecret(root),
        dataDirectory: join(getDataDirectory(root), "live"),
        expireAfter: parseDuration(liveOptions.expireAfter ?? "30d"),
      });
      writeFileSync(join(getDataDirectory(root), "relay-port"), String(started.port));
      log(`relay at ${colorUrl(started.networkUrl ?? `http://localhost:${started.port}`)}`);
      if (liveOptions.tunnel ?? isTrue(env.PRESENTER_TUNNEL)) {
        openTunnel().catch((error: unknown) =>
          log(`couldn't start a tunnel: ${String(error)}`, true),
        );
      }
      return started;
    })();
    relay.catch(() => (relay = null));
    return relay;
  };

  const openTunnel = (): Promise<Tunnel> => {
    if (tunnel !== null) {
      return tunnel;
    }
    const opening = (async () => {
      const server = await startRelay();
      const started = await startTunnel(server.port);
      server.setPublicUrl(started.url);
      log(`tunnel open at ${colorUrl(started.url)}`);
      void started.closed.then(() => {
        // It's cleared before being closed on purpose
        if (tunnel === opening) {
          tunnel = null;
          server.setPublicUrl(null);
          log("the tunnel stopped, so phones on other networks can't join", true);
        }
      });
      return started;
    })();
    tunnel = opening;
    opening.catch(() => (tunnel = null));
    return opening;
  };

  const closeTunnel = async (): Promise<void> => {
    const closing = tunnel;
    tunnel = null;
    if (closing === null) {
      return;
    }
    try {
      (await closing).stop();
      log("tunnel closed");
    } catch {
      // It hadn't started
    }
    const server = await relay;
    server?.setPublicUrl(null);
  };

  /** Finds a presentation's relay: the one it names, a hosted one, or one on this computer. */
  const connect = async (requestedUrl: string | null): Promise<LiveConnection> => {
    const hosted = hostedUrl();
    if (requestedUrl !== null || hosted !== null) {
      const url = requestedUrl ?? hosted!;
      // The secret from the environment is only sent to the relay it's for
      const isHosted = hosted !== null && sameRelay(url, hosted);
      if (!isHosted && getEnvCredential() !== null) {
        log(
          `this presentation uses the relay at ${url}. To use the secret or invite in your ` +
            `environment with it, set PRESENTER_LIVE_URL to that address too.`,
        );
      }
      return {
        url,
        credential: isHosted ? getEnvCredential() : null,
        tunnelPath: null,
        tunnel: false,
      };
    }
    const runningUrl = relay === null ? await findRunningRelay(config!.root) : null;
    if (runningUrl !== null) {
      const credential = { secret: getLocalRelaySecret(config!.root) };
      return { url: runningUrl, credential, tunnelPath: null, tunnel: false };
    }
    const server = await startRelay();
    return {
      url: `http://localhost:${server.port}`,
      credential: { secret: getLocalRelaySecret(config!.root) },
      tunnelPath: `${API_PATH}/tunnel`,
      tunnel: tunnel !== null,
    };
  };

  return {
    name: "presenter",

    config: (userConfig) => ({
      server: {
        fs: {
          // The relay's secret and responses are in the project, which Vite serves files from
          deny: [
            ...(userConfig.server?.fs?.deny === undefined ? DEFAULT_DENIED_FILES : []),
            `**/${DATA_DIRECTORY}/**`,
          ],
        },
      },
    }),

    configResolved(resolvedConfig) {
      config = resolvedConfig;
      env = loadEnv(resolvedConfig.mode, resolvedConfig.envDir, "PRESENTER_");
    },

    // Other ways to import a file, like `?raw`, are part of its ID
    async transform(code, id) {
      return markdownOptions !== false &&
        config !== null &&
        id.endsWith(".md") &&
        !config.assetsInclude(id)
        ? {
            code: await transformMarkdownSlides(this, code, id, config, markdownOptions),
            map: null,
          }
        : null;
    },

    configureServer(server) {
      // Shows the error on the page, as Vite does for ones that this plugin throws itself
      server.ws.on(MARKDOWN_ERROR_EVENT, ({ message }: { message: string }, client) => {
        client.send({ type: "error", err: { message, stack: "", plugin: "presenter" } });
      });

      server.httpServer?.once("close", () => {
        void relay?.then((started) => started.close()).catch(() => {});
        void tunnel?.then((started) => started.stop()).catch(() => {});
      });

      server.middlewares.use(API_PATH, (request, response, next) => {
        if (!isFromThisComputer(request) || !isFromThisSite(request)) {
          sendJson(response, 403, { error: "Only a presentation on this computer can use this." });
          return;
        }
        if (isLiveOff()) {
          sendJson(response, 404, { error: "Live presentations are off here." });
          return;
        }
        const url = new URL(request.url ?? "/", "http://localhost");
        const fail = (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          log(message, true);
          sendJson(response, 500, { error: message });
        };
        if (url.pathname === "/connect" && request.method === "GET") {
          connect(url.searchParams.get("url")).then(
            (connection) => sendJson(response, 200, connection),
            (error: unknown) => fail(`couldn't start the relay: ${String(error)}`),
          );
          return;
        }
        if (url.pathname === "/tunnel" && request.method === "POST") {
          openTunnel().then(
            (started) => sendJson(response, 200, { url: started.url }),
            (error: unknown) => fail(`couldn't start a tunnel: ${String(error)}`),
          );
          return;
        }
        if (url.pathname === "/tunnel" && request.method === "DELETE") {
          closeTunnel().then(
            () => sendJson(response, 200, {}),
            (error: unknown) => fail(`couldn't close the tunnel: ${String(error)}`),
          );
          return;
        }
        next();
      });
    },

    transformIndexHtml() {
      if (isLiveOff() || config === null) {
        return;
      }
      let injected: InjectedLiveConfig;
      if (config.command === "build") {
        // Built presentations only know a hosted relay's address; secrets never go into them
        const url = hostedUrl();
        if (url === null) {
          return;
        }
        injected = { url };
      } else {
        injected = { connectPath: `${API_PATH}/connect` };
      }
      return [
        {
          tag: "script",
          children: `window.${INJECTED_LIVE_CONFIG_KEY} = ${JSON.stringify(injected).replace(/</g, "\\u003c")};`,
          injectTo: "head-prepend",
        },
      ];
    },
  };

  function getEnvCredential(): LiveCredential | null {
    if (env.PRESENTER_RELAY_INVITE) {
      return { invite: env.PRESENTER_RELAY_INVITE };
    }
    if (env.PRESENTER_RELAY_SECRET) {
      return { secret: env.PRESENTER_RELAY_SECRET };
    }
    return null;
  }
}

function sameRelay(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/**
 * Returns the folder for a project's live data, like responses, making it if needed. It ignores
 * itself in git, since it holds the relay's secret.
 */
function getDataDirectory(root: string): string {
  const directory = resolve(root, DATA_DIRECTORY);
  if (!existsSync(directory)) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, ".gitignore"), "# Data and secrets of live presentations\n*\n");
  }
  return directory;
}

/** Returns the secret for this computer's relay, making one the first time. */
function getLocalRelaySecret(root: string): string {
  const path = join(getDataDirectory(root), "relay-secret");
  try {
    const secret = readFileSync(path, "utf8").trim();
    if (secret.length >= 16) {
      return secret;
    }
  } catch {
    // Not made yet
  }
  const secret = randomBytes(24).toString("base64url");
  writeFileSync(path, `${secret}\n`, { mode: 0o600 });
  return secret;
}

/**
 * Returns the address of a relay that another dev server for this project is running, if one is.
 * It's used instead of a second one, which would save over its responses.
 */
async function findRunningRelay(root: string): Promise<string | null> {
  try {
    const port = readFileSync(join(getDataDirectory(root), "relay-port"), "utf8").trim();
    const url = `http://localhost:${port}`;
    const response = await fetch(`${url}${ADMIN_API_PATH}/rooms`, {
      headers: { Authorization: `Bearer ${getLocalRelaySecret(root)}` },
      signal: AbortSignal.timeout(1000),
    });
    // Another program could be using the port since
    const { rooms } = (await response.json()) as { rooms?: unknown };
    return Array.isArray(rooms) ? url : null;
  } catch {
    return null;
  }
}

function isTrue(value: string | undefined): boolean {
  return value !== undefined && /^(1|true|yes|on)$/i.test(value);
}

/**
 * Whether a request comes from this computer, rather than another device on the network, and
 * names this computer as its host, so that other websites can't reach it by DNS rebinding.
 */
function isFromThisComputer(request: IncomingMessage): boolean {
  const address = request.socket.remoteAddress ?? "";
  const isLoopback = address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
  const host = (request.headers.host ?? "").replace(/:\d+$/, "");
  return isLoopback && (host === "localhost" || host === "127.0.0.1" || host === "[::1]");
}

/**
 * Whether a request comes from one of the dev server's own pages, rather than from another website
 * or a different server on this computer, since the answer can have the relay's secret in it.
 */
function isFromThisSite({ headers }: IncomingMessage): boolean {
  const site = headers["sec-fetch-site"];
  if (site !== undefined) {
    return site === "same-origin" || site === "none";
  }
  // Older browsers only say where a request is from if it's another site or changes something
  try {
    return headers.origin === undefined || new URL(headers.origin).host === headers.host;
  } catch {
    return false;
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(body));
}

/** Whether the terminal shows colors, as Vite decides for its own output. */
const isColorful =
  typeof process !== "undefined" &&
  !process.env.NO_COLOR &&
  (Boolean(process.env.FORCE_COLOR) ||
    (process.stdout?.isTTY === true && process.env.TERM !== "dumb"));

function bold(text: string): string {
  return isColorful ? `\x1b[1m${text}\x1b[22m` : text;
}

/** Shows an address as Vite shows the dev server's: cyan, with a bold port and a trailing slash. */
function colorUrl(url: string): string {
  const withSlash = url.endsWith("/") ? url : `${url}/`;
  if (!isColorful) {
    return withSlash;
  }
  return `\x1b[36m${withSlash.replace(/:(\d+)\//, (_, port: string) => `:${bold(port)}/`)}\x1b[39m`;
}
