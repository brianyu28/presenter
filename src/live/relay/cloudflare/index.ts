/**
 * The relay for live presentations on Cloudflare: a Worker, with a Durable Object for each room and
 * one that lists them. `create-presenter --relay cloudflare` makes a project that deploys it.
 */
import { DurableObject } from "cloudflare:workers";

import { ClientMessage, LiveErrorCode, ServerMessage } from "../../protocol/messages";
import { handleAdminRequest, RelayAdmin } from "../admin";
import {
  ConnectionInfo,
  LiveRoom,
  refuseConnection,
  RelayConnection,
  RoomExport,
  RoomSummary,
} from "../LiveRoom";
import { NOT_FOUND_PAGE, RelayPage, relayPage } from "../pages";
import { parseDuration } from "../parseDuration";
import { DEFAULT_RELAY_LIMITS, SPARE_CONNECTIONS } from "../Relay";
import { RelayAuth } from "../RelayAuth";
import { RoomMeta } from "../RoomData";
import { matchAdminPath, matchRelayPath } from "../routes";
import { createInviteStore, Invite, RoomStorage } from "../storage";

/** What the Worker is configured with, in `wrangler.jsonc` and its secrets. */
export interface RelayEnv {
  readonly ROOMS: DurableObjects<Room>;
  readonly REGISTRY: DurableObjects<Registry>;
  /** The relay's secret. Required unless `PRESENTER_RELAY_OPEN` is "true". */
  readonly PRESENTER_RELAY_SECRET?: string;
  /** "true" lets anyone open rooms. */
  readonly PRESENTER_RELAY_OPEN?: string;
  /** How long rooms are kept after their presenter leaves, like "30d", or "never". */
  readonly PRESENTER_RELAY_EXPIRE_AFTER?: string;
}

/** Durable Objects of one class, by name. */
export interface DurableObjects<T> {
  idFromName(name: string): unknown;
  get(id: any): T;
}

/** What a socket keeps while its room sleeps. */
interface Attachment {
  readonly room: string;
  readonly info: ConnectionInfo | null;
  /** When the socket connected */
  readonly connected: number;
}

/** How long sockets have to join before a full room can close them. */
const JOIN_TIMEOUT = 10_000;

/** Durable Object storage writes and deletes at most this many keys at once. */
const MAX_KEYS = 128;
const DAY = 24 * 60 * 60 * 1000;

const PING = JSON.stringify({ type: "ping" } satisfies ClientMessage);
const PONG = JSON.stringify({ type: "pong" } satisfies ServerMessage);

/** The Worker, which serves the relay's pages and passes connections to their rooms. */
export const relayWorker = {
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    const route = matchRelayPath(pathname);
    const isWebSocket = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
    let auth: RelayAuth;
    let expireAfter: number | null;
    try {
      auth = getAuth(env);
      expireAfter = getExpireAfter(env);
    } catch (error) {
      const message = `This relay isn't set up: ${(error as Error).message}`;
      console.error("Live relay:", message);
      return isWebSocket
        ? refuseWebSocket("not-allowed", message)
        : new Response(message, { status: 500 });
    }

    const adminRoute = matchAdminPath(pathname);
    if (adminRoute !== null) {
      const adminRequest = {
        method: request.method,
        authorization: request.headers.get("Authorization"),
        body: () => request.text(),
      };
      return toResponse(
        await handleAdminRequest(adminRoute, adminRequest, auth, createAdmin(env, expireAfter)),
      );
    }
    if (route === null) {
      return toResponse(NOT_FOUND_PAGE);
    }
    if (route.kind !== "socket") {
      return toResponse(relayPage(route));
    }
    return isWebSocket
      ? getRoom(env, route.room).fetch(request)
      : new Response("Expected a WebSocket.", { status: 426 });
  },
};

/**
 * One presentation's room. Its responses are kept in the Durable Object's storage until they expire
 * or are deleted.
 */
export class Room extends DurableObject<RelayEnv> {
  private room: LiveRoom | null = null;
  private readonly connections = new WeakMap<WebSocket, RelayConnection>();
  /** Changes to the list of rooms and the alarm, made one at a time so that the last one wins. */
  private updates: Promise<void> = Promise.resolve();

  constructor(...args: ConstructorParameters<typeof DurableObject<RelayEnv>>) {
    super(...args);
    // Answers pings without waking up
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async fetch(request: Request): Promise<Response> {
    const route = matchRelayPath(new URL(request.url).pathname);
    if (route?.kind !== "socket") {
      return new Response("Not found.", { status: 404 });
    }
    const limit = DEFAULT_RELAY_LIMITS.viewers + SPARE_CONNECTIONS;
    const { length } = this.ctx.getWebSockets();
    if (length >= limit && length - this.closeIdleSockets() >= limit) {
      return refuseWebSocket("room-full", "This presentation's audience is full.");
    }
    const { 0: client, 1: server } = new WebSocketPair();
    // Sleeping rooms keep their sockets, and wake up for their messages
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      room: route.room,
      info: null,
      connected: Date.now(),
    } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Rooms refuse messages over their limits without closing the connection, up to this
    if (
      typeof message !== "string" ||
      message.length > 2 * DEFAULT_RELAY_LIMITS.controlMessageBytes
    ) {
      socket.close(1009, "That message is too long.");
      return;
    }
    await this.getRoom(roomOf(socket)).handleMessage(this.getConnection(socket), message);
  }

  async webSocketClose(socket: WebSocket, code: number = 1000): Promise<void> {
    try {
      // Answers the close, which clients wait for. Some codes only say why none was given.
      socket.close(code === 1005 || code === 1006 || code === 1015 ? 1000 : code);
    } catch {
      // Already closed
    }
    await this.getRoom(roomOf(socket)).handleClose(this.getConnection(socket));
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
  }

  /** For the admin page: what the room holds, or `null` if nothing or it just expired. */
  async summary(name: string): Promise<RoomSummary | null> {
    await this.checkExpiry(name);
    return this.getRoom(name).summary();
  }

  /** For the admin page: the room's responses and what its audience was shown. */
  export(name: string): Promise<RoomExport | null> {
    return this.getRoom(name).export();
  }

  /** For the admin page: deletes the room's data, returning whether it had any. */
  destroy(name: string): Promise<boolean> {
    // This also takes the room off the list, even if it had no data left
    return this.getRoom(name).destroy();
  }

  /** Disconnects the presenter and remotes if the invite that opened the room is gone. */
  checkOwner(name: string): Promise<void> {
    return this.getRoom(name).checkOwner();
  }

  /** Deletes the room's data if it has expired, or sets the alarm for when it will. */
  async checkExpiry(name: string): Promise<void> {
    const room = this.getRoom(name);
    if (await room.expireIfDue()) {
      return;
    }
    const summary = await room.summary();
    if (summary === null || getExpireAfter(this.env) === null) {
      await this.ctx.storage.deleteAlarm();
    } else {
      // While the presenter is here, check again later, in case their leaving goes unnoticed
      await this.ctx.storage.setAlarm(summary.expires ?? Date.now() + DAY);
    }
  }

  async alarm(): Promise<void> {
    const name = await this.ctx.storage.get<string>("name");
    if (name !== undefined) {
      await this.checkExpiry(name);
    }
  }

  private getRoom(name: string): LiveRoom {
    this.room ??= new LiveRoom({
      name,
      auth: getAuth(this.env),
      storage: createStorage(this.ctx.storage),
      limits: DEFAULT_RELAY_LIMITS,
      expireAfter: getExpireAfter(this.env),
      connections: () => this.ctx.getWebSockets().map((socket) => this.getConnection(socket)),
      onMetaChange: (meta) => {
        this.updates = this.updates
          .then(() => this.updateRegistry(name, meta))
          .catch((error: unknown) => console.error("Live relay:", error));
        this.ctx.waitUntil(this.updates);
      },
    });
    return this.room;
  }

  /** Keeps the list of rooms and the expiry alarm up to date as presenters come and go. */
  private async updateRegistry(name: string, meta: RoomMeta | null): Promise<void> {
    const { storage } = this.ctx;
    const registry = getRegistry(this.env);
    if (meta === null) {
      await storage.deleteAlarm();
      await storage.delete(["name"]);
      await registry.removeRoom(name);
      return;
    }
    // The alarm only knows the Durable Object, and not the room's name
    await storage.put({ name });
    const expireAfter = getExpireAfter(this.env);
    if (expireAfter !== null) {
      await storage.setAlarm(meta.lastPresenter + expireAfter);
    }
    await registry.addRoom(name, meta.owner.type === "invite" ? meta.owner.id : null);
  }

  /** Closes sockets that never joined, returning how many, so that they can't fill the room. */
  private closeIdleSockets(): number {
    const idle = this.ctx.getWebSockets().filter((socket) => {
      const { connected } = socket.deserializeAttachment() as Attachment;
      return this.getConnection(socket).info === null && Date.now() - connected > JOIN_TIMEOUT;
    });
    idle.forEach((socket) => this.getConnection(socket).close(1008, "Join the room first."));
    return idle.length;
  }

  /** Wraps a socket for the room, keeping what the room knows about it through sleeps. */
  private getConnection(socket: WebSocket): RelayConnection {
    let connection = this.connections.get(socket);
    if (connection === undefined) {
      const { room, info: initialInfo, connected } = socket.deserializeAttachment() as Attachment;
      let info = initialInfo;
      connection = {
        get info() {
          return info;
        },
        set info(next) {
          info = next;
          attempt(() => socket.serializeAttachment({ room, info, connected } satisfies Attachment));
        },
        send: (text) => attempt(() => socket.send(text)),
        close: (code, reason) => attempt(() => socket.close(code, reason)),
      };
      this.connections.set(socket, connection);
    }
    return connection;
  }
}

/**
 * The relay's invites, and the names of rooms with data, since a Worker can't list its Durable
 * Objects. There's one registry, and rooms add and remove themselves.
 */
export class Registry extends DurableObject<RelayEnv> {
  private readonly invites = createInviteStore(createStorage(this.ctx.storage));

  /** Lists a room, with the invite that opened it, if one did. */
  async addRoom(name: string, invite: string | null): Promise<void> {
    await this.ctx.storage.put({ [`room:${name}`]: { invite } satisfies ListedRoom });
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + DAY);
    }
  }

  async removeRoom(name: string): Promise<void> {
    await this.ctx.storage.delete([`room:${name}`]);
  }

  /** Returns the names of rooms with data, or of only the ones that an invite opened. */
  async roomNames(invite?: string): Promise<string[]> {
    const rooms = await this.ctx.storage.list<ListedRoom>({ prefix: "room:" });
    return Array.from(rooms)
      .filter(([, room]) => invite === undefined || room.invite === invite)
      .map(([key]) => key.slice("room:".length));
  }

  getInvite(id: string): Promise<Invite | null> {
    return this.invites.get(id);
  }

  listInvites(): Promise<Invite[]> {
    return this.invites.list();
  }

  putInvite(invite: Invite): Promise<void> {
    return this.invites.put(invite);
  }

  deleteInvite(id: string): Promise<boolean> {
    return this.invites.delete(id);
  }

  /** Tells rooms, which set their own alarms, if how long to keep them has changed since. */
  async alarm(): Promise<void> {
    const { storage } = this.ctx;
    const expireAfter = getExpireAfter(this.env);
    const names = await this.roomNames();
    if ((await storage.get("expire-after")) !== expireAfter) {
      for (const name of names) {
        await getRoom(this.env, name).checkExpiry(name);
      }
      await storage.put({ "expire-after": expireAfter });
    }
    if (names.length > 0) {
      await storage.setAlarm(Date.now() + DAY);
    }
  }
}

interface ListedRoom {
  readonly invite: string | null;
}

function createAdmin(env: RelayEnv, expireAfter: number | null): RelayAdmin {
  const registry = getRegistry(env);
  return {
    expireAfter,
    persistent: true,
    invites: {
      list: () => registry.listInvites(),
      put: (invite) => registry.putInvite(invite),
    },
    async listRooms() {
      const names = await registry.roomNames();
      const summaries = await Promise.all(names.map((name) => getRoom(env, name).summary(name)));
      return summaries
        .filter((summary) => summary !== null)
        .sort((a, b) => b.lastPresenter - a.lastPresenter);
    },
    exportRoom: (name) => getRoom(env, name).export(name),
    deleteRoom: (name) => getRoom(env, name).destroy(name),
    async revokeInvite(id) {
      const isDeleted = await registry.deleteInvite(id);
      const names = await registry.roomNames(id);
      await Promise.all(names.map((name) => getRoom(env, name).checkOwner(name)));
      return isDeleted;
    },
  };
}

function getRoom(env: RelayEnv, name: string): Room {
  return env.ROOMS.get(env.ROOMS.idFromName(name));
}

function getRegistry(env: RelayEnv): Registry {
  return env.REGISTRY.get(env.REGISTRY.idFromName("registry"));
}

function getAuth(env: RelayEnv): RelayAuth {
  return new RelayAuth({
    secret: env.PRESENTER_RELAY_SECRET ?? null,
    open: env.PRESENTER_RELAY_OPEN === "true",
    invites: { get: (id) => getRegistry(env).getInvite(id) },
  });
}

function getExpireAfter(env: RelayEnv): number | null {
  return parseDuration(env.PRESENTER_RELAY_EXPIRE_AFTER ?? "30d");
}

function roomOf(socket: WebSocket): string {
  return (socket.deserializeAttachment() as Attachment).room;
}

/** Uses a socket that may have closed already, which throws. */
function attempt(use: () => void): void {
  try {
    use();
  } catch {
    // Its room hears that it closed on its own
  }
}

function createStorage(storage: DurableObject["ctx"]["storage"]): RoomStorage {
  return {
    get: (key) => storage.get(key),
    list: (prefix) => storage.list({ prefix }),
    async put(entries) {
      for (const pairs of chunks(Object.entries(entries))) {
        await storage.put(Object.fromEntries(pairs));
      }
    },
    async delete(keys) {
      for (const chunk of chunks(keys)) {
        await storage.delete(chunk);
      }
    },
    async deleteAll() {
      await storage.deleteAlarm();
      await storage.deleteAll();
    },
  };
}

function* chunks<T>(items: readonly T[]): Generator<T[]> {
  for (let start = 0; start < items.length; start += MAX_KEYS) {
    yield items.slice(start, start + MAX_KEYS);
  }
}

/** Accepts a WebSocket only to say why it can't join, which clients can't read from a response. */
function refuseWebSocket(code: LiveErrorCode, message: string): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  refuseConnection(
    {
      info: null,
      send: (text) => server.send(text),
      close: (closeCode, reason) => server.close(closeCode, reason),
    },
    code,
    message,
  );
  return new Response(null, { status: 101, webSocket: client });
}

function toResponse(page: RelayPage): Response {
  return new Response(page.body, { status: page.status, headers: page.headers });
}
