import { createServer, IncomingMessage, Server, ServerResponse } from "http";
import { networkInterfaces } from "os";
import { Duplex } from "stream";
import { WebSocketServer } from "ws";

import { handleAdminRequest } from "../relay/admin";
import { refuseConnection, RelayConnection } from "../relay/LiveRoom";
import { NOT_FOUND_PAGE, RelayPage, relayPage } from "../relay/pages";
import { DEFAULT_RELAY_LIMITS, Relay } from "../relay/Relay";
import { RelayAuth } from "../relay/RelayAuth";
import { matchAdminPath, matchRelayPath } from "../relay/routes";
import { createMemoryStorage } from "../relay/storage";
import { createConnection, JOIN_TIMEOUT } from "./createConnection";
import { createFileRelayStorage, flushFileStorage } from "./createFileStorage";

export interface RelayServerOptions {
  readonly port: number;
  /** Where to listen. Defaults to every network interface, so phones can connect. */
  readonly host?: string;
  /** Tries the next ports if `port` is taken, unless this is set. */
  readonly strictPort?: boolean;
  /** The relay's secret, which locks it. Required unless `open` is set. */
  readonly secret?: string | null;
  /** Lets anyone open rooms. */
  readonly open?: boolean;
  /** A folder to keep rooms in, so they survive restarts. Rooms are only in memory without one. */
  readonly dataDirectory?: string | null;
  /**
   * Where phones can reach the relay, like a tunnel's or a proxy's address, if that isn't where the
   * presenter does. A presenter on this computer is told its address on the local network instead.
   */
  readonly publicUrl?: string | null;
  /** Most rooms that can have a presenter connected at once. */
  readonly maxRooms?: number;
  /** Most connections to all rooms together. */
  readonly maxConnections?: number;
  /** How long rooms are kept after their presenter leaves, in milliseconds, or `null` for ever. */
  readonly expireAfter?: number | null;
}

export interface RelayServer {
  readonly port: number;
  /** Where phones can reach the relay now, if it was given. */
  readonly publicUrl: string | null;
  /** The relay's address on the local network, or `null` if it only listens on this computer. */
  readonly networkUrl: string | null;
  /** Changes where phones can reach the relay, like after a tunnel starts. */
  setPublicUrl(url: string | null): void;
  close(): Promise<void>;
}

const DEFAULT_MAX_CONNECTIONS = 10_000;
/** How long connections have to close by themselves when the relay stops, in milliseconds. */
const CLOSE_TIMEOUT = 1000;
/** How often to check whether this computer changed networks, in milliseconds. */
const NETWORK_CHECK_INTERVAL = 3000;

/** Starts a relay as a Node HTTP server, serving its pages and sockets. */
export async function startRelayServer(options: RelayServerOptions): Promise<RelayServer> {
  const { dataDirectory = null, host = "0.0.0.0" } = options;
  const storage =
    dataDirectory === null ? createMemoryStorage() : createFileRelayStorage(dataDirectory);
  const auth = new RelayAuth({
    secret: options.secret ?? null,
    open: options.open ?? false,
    invites: storage.invites,
  });

  let port = options.port;
  let publicUrl: string | null = options.publicUrl ?? null;
  // Phones on the network can only reach a relay that listens beyond this computer
  const isOnNetwork = host === "0.0.0.0" || host === "::";
  const getNetworkUrl = () => (isOnNetwork ? getLocalNetworkUrl(port) : null);
  /** Connections from this computer, whose own address for the relay wouldn't work on phones. */
  const localConnections = new WeakSet<RelayConnection>();

  const relay = new Relay({
    auth,
    storage,
    publicUrl: (connection) =>
      publicUrl ?? (localConnections.has(connection) ? getNetworkUrl() : null),
    ...(options.expireAfter === undefined ? {} : { expireAfter: options.expireAfter }),
    ...(options.maxRooms === undefined ? {} : { maxRooms: options.maxRooms }),
  });

  const handleRequest = (request: IncomingMessage, response: ServerResponse): void => {
    const pathname = getPathname(request);
    const adminRoute = matchAdminPath(pathname);
    if (adminRoute !== null) {
      handleAdminRequest(
        adminRoute,
        {
          method: request.method ?? "GET",
          authorization: request.headers.authorization ?? null,
          body: () => readBody(request),
        },
        auth,
        relay,
      ).then(
        (page) => sendPage(response, page),
        (error: unknown) => {
          console.error("Live relay:", error);
          sendPage(response, { ...NOT_FOUND_PAGE, status: 500, body: "Something went wrong." });
        },
      );
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendPage(response, { ...NOT_FOUND_PAGE, status: 405 });
      return;
    }
    const route = matchRelayPath(pathname);
    if (route === null || route.kind === "socket") {
      sendPage(response, NOT_FOUND_PAGE);
      return;
    }
    sendPage(response, relayPage(route));
  };

  const server = createServer(handleRequest);
  const webSockets = new WebSocketServer({
    noServer: true,
    // Rooms refuse messages over their limits without closing the connection, up to this
    maxPayload: 2 * DEFAULT_RELAY_LIMITS.controlMessageBytes,
    perMessageDeflate: false,
  });
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Without a listener, a client that disconnects during the handshake would end the process
    socket.on("error", () => socket.destroy());
    const route = matchRelayPath(getPathname(request));
    if (route === null || route.kind !== "socket") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n", () => socket.destroy());
      return;
    }

    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
      const connection = createConnection(webSocket);
      if (isFromThisComputer(request)) {
        localConnections.add(connection);
      }
      if (webSockets.clients.size > (options.maxConnections ?? DEFAULT_MAX_CONNECTIONS)) {
        refuseConnection(connection, "relay-full", "Too many people are connected to this relay.");
        return;
      }
      const handlers = relay.connect(route.room, connection);
      if (handlers === null) {
        return;
      }
      const joinTimer = setTimeout(() => {
        if (connection.info === null) {
          connection.close(1008, "Join the room first.");
        }
      }, JOIN_TIMEOUT);
      webSocket.on("message", (data) => handlers.message(String(data)));
      webSocket.on("close", () => {
        clearTimeout(joinTimer);
        handlers.close();
      });
    });
  });

  port = await listen(server, port, host, options.strictPort ?? false);

  // Presenters show this address to their audience, so they hear when it changes
  let networkUrl = getNetworkUrl();
  const networkTimer = setInterval(() => {
    const url = getNetworkUrl();
    if (url !== networkUrl) {
      networkUrl = url;
      relay.sendAddress();
    }
  }, NETWORK_CHECK_INTERVAL);
  networkTimer.unref();

  return {
    get port() {
      return port;
    },
    get publicUrl() {
      return publicUrl;
    },
    get networkUrl() {
      return getNetworkUrl();
    },
    setPublicUrl(url) {
      publicUrl = url;
      relay.sendAddress();
    },
    async close() {
      clearInterval(networkTimer);
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      await relay.close();
      flushFileStorage();
      // Phones that are asleep or gone don't answer
      const timer = setTimeout(() => {
        for (const webSocket of webSockets.clients) {
          webSocket.terminate();
        }
        server.closeAllConnections();
      }, CLOSE_TIMEOUT);
      server.closeIdleConnections();
      await closed;
      clearTimeout(timer);
    },
  };
}

function sendPage(response: ServerResponse, page: RelayPage): void {
  response.writeHead(page.status, page.headers);
  response.end(page.body);
}

/**
 * Whether a connection comes from this computer and names it as the host, rather than coming
 * through a proxy here from somewhere else.
 */
function isFromThisComputer({ headers, socket }: IncomingMessage): boolean {
  const address = socket.remoteAddress ?? "";
  const host = (headers.host ?? "").replace(/:\d+$/, "");
  return (
    /^(::ffff:)?127\.|^::1$/.test(address) &&
    /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(host) &&
    headers.forwarded === undefined &&
    headers["x-forwarded-for"] === undefined
  );
}

function getPathname(request: IncomingMessage): string {
  try {
    return new URL(request.url ?? "/", "http://relay").pathname;
  } catch {
    return "/";
  }
}

/** Listens on a port, or on the next free one after it unless `strictPort` is set. */
function listen(server: Server, port: number, host: string, strictPort: boolean): Promise<number> {
  return new Promise((resolve, reject) => {
    const tryPort = (candidate: number) => {
      const onError = (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE" && !strictPort && candidate < port + 20) {
          tryPort(candidate + 1);
        } else {
          reject(error);
        }
      };
      server.once("error", onError);
      server.listen(candidate, host, () => {
        server.off("error", onError);
        const address = server.address();
        resolve(typeof address === "object" && address !== null ? address.port : candidate);
      });
    };
    tryPort(port);
  });
}

/** Returns this computer's address on the local network, like `http://192.168.1.20:8787`. */
function getLocalNetworkUrl(port: number): string | null {
  const candidates = Object.entries(networkInterfaces()).flatMap(([name, addresses = []]) =>
    addresses
      // Addresses that start with 169.254 are for interfaces that aren't on a network
      .filter(
        ({ family, internal, address }) =>
          family === "IPv4" && !internal && !address.startsWith("169.254."),
      )
      .map(({ address }) => ({ name, address })),
  );
  // Prefer Wi-Fi and Ethernet over virtual interfaces, like VPNs and containers
  const best = candidates.find(({ name }) => /^(en|eth|wlan|wl)/.test(name)) ?? candidates[0];
  return best === undefined ? null : `http://${best.address}:${port}`;
}

const MAX_BODY_BYTES = 16 * 1024;

/** Reads a small request body, like an admin page's form. */
function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("The request is too big."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}
