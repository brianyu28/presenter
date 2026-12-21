import { createServer, IncomingMessage, Server, ServerResponse } from "http";
import { networkInterfaces } from "os";
import { Duplex } from "stream";

import { handleAdminRequest } from "../relay/admin";
import { RelayConnection } from "../relay/LiveRoom";
import { NOT_FOUND_PAGE, RelayPage, relayPage } from "../relay/pages";
import { ConnectionHandlers, DEFAULT_RELAY_LIMITS, Relay } from "../relay/Relay";
import { RelayAuth } from "../relay/RelayAuth";
import { matchAdminPath, matchRelayPath } from "../relay/routes";
import { createMemoryStorage } from "../relay/storage";
import { createFileRelayStorage, flushFileStorage } from "./createFileStorage";
import { WebSocketConnection } from "./WebSocketConnection";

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
   * Where phones can reach the relay, like a tunnel's or a host's address. Defaults to this
   * computer's address on the local network.
   */
  readonly publicUrl?: string | null;
  readonly maxRooms?: number;
  /** How long rooms are kept after their presenter leaves, in milliseconds, or `null` for ever. */
  readonly expireAfter?: number | null;
}

export interface RelayServer {
  readonly port: number;
  /** Where phones can reach the relay now. */
  readonly publicUrl: string | null;
  /** Changes where phones can reach the relay, like after a tunnel starts. */
  setPublicUrl(url: string | null): void;
  close(): Promise<void>;
}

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
  const getPublicUrl = () => publicUrl ?? (isOnNetwork ? getLocalNetworkUrl(port) : null);

  const relay = new Relay({
    auth,
    storage,
    publicUrl: getPublicUrl,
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
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const route = matchRelayPath(getPathname(request));
    if (route === null || route.kind !== "socket") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }

    let handlers: ConnectionHandlers | null = null;
    const connection: RelayConnection = {
      info: null,
      send: (text) => webSocket?.send(text),
      close: (code, reason) => webSocket?.close(code, reason),
    };
    const webSocket = WebSocketConnection.accept(request, socket, head, {
      maxMessageBytes: DEFAULT_RELAY_LIMITS.controlMessageBytes,
      onMessage: (text) => handlers?.message(text),
      onClose: () => handlers?.close(),
    });
    if (webSocket === null) {
      return;
    }
    handlers = relay.connect(route.room, connection);
    if (handlers === null) {
      webSocket.close(1013, "The relay is full.");
    }
  });

  port = await listen(server, port, host, options.strictPort ?? false);

  return {
    get port() {
      return port;
    },
    get publicUrl() {
      return getPublicUrl();
    },
    setPublicUrl(url) {
      publicUrl = url;
    },
    close: () =>
      new Promise<void>((resolve) => {
        relay.close();
        flushFileStorage();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

function sendPage(response: ServerResponse, page: RelayPage): void {
  response.writeHead(page.status, page.headers);
  response.end(page.body);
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
  const candidates: string[] = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        // Prefer Wi-Fi and Ethernet over virtual interfaces, like VPNs and containers
        if (/^(en|eth|wlan|wl)/.test(name)) {
          candidates.unshift(address.address);
        } else {
          candidates.push(address.address);
        }
      }
    }
  }
  const address = candidates[0];
  return address === undefined ? null : `http://${address}:${port}`;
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
