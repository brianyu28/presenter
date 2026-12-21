import { DurableObject } from "cloudflare:workers";
import {
  type ConnectionInfo,
  createInviteStore,
  DEFAULT_RELAY_LIMITS,
  handleAdminRequest,
  type Invite,
  type InviteStore,
  LiveRoom,
  matchAdminPath,
  matchRelayPath,
  NOT_FOUND_PAGE,
  parseDuration,
  type RelayConnection,
  type RelayPage,
  relayPage,
  RelayAuth,
  type RoomExport,
  type RoomMeta,
  type RoomStorage,
  type RoomSummary,
} from "presenter/relay";

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  REGISTRY: DurableObjectNamespace<Registry>;
  PRESENTER_RELAY_SECRET?: string;
  RELAY_OPEN?: string;
  EXPIRE_AFTER?: string;
}

/**
 * Handle audience requests, room connections, and admin requests.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const adminRoute = matchAdminPath(pathname);
    if (adminRoute !== null) {
      const result = await handleAdminRequest(
        adminRoute,
        {
          method: request.method,
          authorization: request.headers.get("Authorization"),
          body: () => request.text(),
        },
        getAuth(env),
        {
          expireAfter: getExpireAfter(env),
          persistent: true,
          invites: getInvites(env),
          listRooms: async () => {
            const names = await getRegistry(env).roomNames();
            const summaries = await Promise.all(
              names.map((name) => getRoom(env, name).summary(name)),
            );
            return summaries
              .filter((summary): summary is RoomSummary => summary !== null)
              .sort((a, b) => b.lastPresenter - a.lastPresenter);
          },
          // Calls between Durable Objects loosen some types, like fixed-length arrays
          exportRoom: async (name) => (await getRoom(env, name).export(name)) as RoomExport | null,
          deleteRoom: (name) => getRoom(env, name).destroy(name),
        },
      );
      return send(result);
    }

    const route = matchRelayPath(pathname);
    if (route === null) {
      return send(NOT_FOUND_PAGE);
    }
    if (route.kind !== "socket") {
      return send(relayPage(route));
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket.", { status: 426 });
    }
    return getRoom(env, route.room).fetch(request);
  },
} satisfies ExportedHandler<Env>;

/**
 * One presentation's room. Responses are kept in the Durable Object's storage until they expire or
 * are deleted.
 */
export class Room extends DurableObject<Env> {
  private room: LiveRoom | null = null;
  private readonly connections = new WeakMap<WebSocket, RelayConnection>();

  async fetch(request: Request): Promise<Response> {
    const route = matchRelayPath(new URL(request.url).pathname);
    if (route?.kind !== "socket") {
      return new Response("Not found.", { status: 404 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    // Sleeping rooms keep their sockets, and wake up for their messages
    this.ctx.acceptWebSocket(server, [route.room]);
    server.serializeAttachment({ room: route.room, info: null });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string" || message.length > DEFAULT_RELAY_LIMITS.controlMessageBytes) {
      socket.close(1009, "Message too big.");
      return;
    }
    await this.getRoom(this.nameOf(socket)).handleMessage(this.getConnection(socket), message);
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    this.getRoom(this.nameOf(socket)).handleClose(this.getConnection(socket));
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket);
  }

  /** For the admin page: what the room holds. */
  summary(name: string): Promise<RoomSummary | null> {
    return this.getRoom(name).summary();
  }

  /** For the admin page: the room's responses and what its audience was shown. */
  export(name: string): Promise<RoomExport | null> {
    return this.getRoom(name).export();
  }

  /** For the admin page: deletes the room's data, returning whether it had any. */
  destroy(name: string): Promise<boolean> {
    // This also takes the room out of the index, even if it had no data left
    return this.getRoom(name).destroy();
  }

  /** Deletes the room's data once it has expired, or checks again later. */
  async alarm(): Promise<void> {
    const name = await this.ctx.storage.get<string>("name");
    if (name === undefined) {
      return;
    }
    const room = this.getRoom(name);
    if (!(await room.expireIfDue())) {
      const summary = await room.summary();
      if (summary?.expires != null) {
        await this.ctx.storage.setAlarm(summary.expires);
      }
    }
  }

  private nameOf(socket: WebSocket): string {
    return (socket.deserializeAttachment() as Attachment).room;
  }

  private getRoom(name: string): LiveRoom {
    this.room ??= new LiveRoom({
      name,
      auth: getAuth(this.env),
      storage: createStorage(this.ctx.storage),
      limits: DEFAULT_RELAY_LIMITS,
      expireAfter: getExpireAfter(this.env),
      connections: () => this.ctx.getWebSockets().map((other) => this.getConnection(other)),
      onMetaChange: (meta) => this.ctx.waitUntil(this.onMetaChange(name, meta)),
    });
    return this.room;
  }

  /** Keeps the list of rooms and the expiry alarm up to date as presenters come and go. */
  private async onMetaChange(name: string, meta: RoomMeta | null): Promise<void> {
    const registry = getRegistry(this.env);
    if (meta === null) {
      await this.ctx.storage.deleteAlarm();
      await registry.removeRoom(name);
      return;
    }
    // The room's name, for the alarm, which only knows the Durable Object
    await this.ctx.storage.put("name", name);
    await registry.addRoom(name);
    const expireAfter = getExpireAfter(this.env);
    if (expireAfter !== null) {
      await this.ctx.storage.setAlarm(meta.lastPresenter + expireAfter);
    }
  }

  /** Wraps a socket for the room, keeping what the room knows about it through sleeps. */
  private getConnection(socket: WebSocket): RelayConnection {
    let connection = this.connections.get(socket);
    if (connection === undefined) {
      connection = {
        get info() {
          return (socket.deserializeAttachment() as Attachment).info;
        },
        set info(info) {
          const attachment = socket.deserializeAttachment() as Attachment;
          socket.serializeAttachment({ ...attachment, info });
        },
        send: (text) => {
          try {
            socket.send(text);
          } catch {
            // Already closed
          }
        },
        close: (code, reason) => socket.close(code, reason),
      };
      this.connections.set(socket, connection);
    }
    return connection;
  }
}

/**
 * The relay's invites, and the names of rooms with data for the admin page, since a Worker can't
 * list its Durable Objects. There's one registry, and rooms add and remove themselves.
 */
export class Registry extends DurableObject<Env> {
  private readonly invites = createInviteStore(createStorage(this.ctx.storage));

  async addRoom(name: string): Promise<void> {
    await this.ctx.storage.put(`room:${name}`, true);
  }

  async removeRoom(name: string): Promise<void> {
    await this.ctx.storage.delete(`room:${name}`);
  }

  async roomNames(): Promise<string[]> {
    const rooms = await this.ctx.storage.list({ prefix: "room:" });
    return Array.from(rooms.keys(), (key) => key.slice("room:".length));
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
}

interface Attachment {
  readonly room: string;
  readonly info: ConnectionInfo | null;
}

function getRoom(env: Env, name: string): DurableObjectStub<Room> {
  return env.ROOMS.get(env.ROOMS.idFromName(name));
}

function getRegistry(env: Env): DurableObjectStub<Registry> {
  return env.REGISTRY.get(env.REGISTRY.idFromName("registry"));
}

function getInvites(env: Env): InviteStore {
  const registry = getRegistry(env);
  return {
    get: (id) => registry.getInvite(id),
    list: () => registry.listInvites(),
    put: (invite) => registry.putInvite(invite),
    delete: (id) => registry.deleteInvite(id),
  };
}

function getAuth(env: Env): RelayAuth {
  return new RelayAuth({
    secret: env.PRESENTER_RELAY_SECRET ?? null,
    open: env.RELAY_OPEN === "true",
    invites: getInvites(env),
  });
}

/** How long rooms are kept after their presenter leaves, from `EXPIRE_AFTER`, like "30d". */
function getExpireAfter(env: Env): number | null {
  return parseDuration(env.EXPIRE_AFTER ?? "30d");
}

/** Durable Object storage writes and deletes at most 128 keys at once, so larger ones are split. */
function createStorage(storage: DurableObjectStorage): RoomStorage {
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
  for (let start = 0; start < items.length; start += 128) {
    yield items.slice(start, start + 128);
  }
}

function send(page: RelayPage): Response {
  return new Response(page.body, { status: page.status, headers: page.headers });
}
