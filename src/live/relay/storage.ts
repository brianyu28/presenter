/**
 * Where a room keeps its data, as keys and JSON values. Cloudflare's Durable Object storage fits
 * this directly; the Node relay keeps rooms in files.
 */
export interface RoomStorage {
  get<T>(key: string): Promise<T | undefined>;
  /** Returns every key that starts with `prefix`, sorted by key. */
  list<T>(prefix: string): Promise<Map<string, T>>;
  put(entries: Record<string, unknown>): Promise<void>;
  delete(keys: readonly string[]): Promise<void>;
  /** Removes everything the room has stored. */
  deleteAll(): Promise<void>;
}

/** Where a relay keeps its rooms and invites. */
export interface RelayStorage {
  room(name: string): RoomStorage;
  /** Returns the names of rooms with stored data. */
  rooms(): Promise<string[]>;
  readonly invites: InviteStore;
  /** Whether rooms and invites outlast the relay restarting. */
  readonly persistent: boolean;
}

/**
 * An invite, which lets someone open new rooms without the relay's secret, and only those rooms,
 * until it's deleted.
 */
export interface Invite {
  readonly id: string;
  /** Who it's for, as a note to the relay's owner. */
  readonly name: string;
  /** The rooms' names must start with this, like "alice-". Empty allows any room. */
  readonly prefix: string;
  /** When it was made, in milliseconds since 1970. */
  readonly created: number;
  /** When it stops working, in milliseconds since 1970, or `null` for never. */
  readonly expires: number | null;
}

/** Where a relay keeps its invites. */
export interface InviteStore {
  get(id: string): Promise<Invite | null>;
  /** Returns every invite, newest first. */
  list(): Promise<Invite[]>;
  put(invite: Invite): Promise<void>;
  /** Deletes an invite, returning whether there was one. */
  delete(id: string): Promise<boolean>;
}

/** Keeps rooms' data and invites in memory only, until the process ends. */
export function createMemoryStorage(): RelayStorage {
  const rooms = new Map<string, Map<string, unknown>>();
  const invites = new Map<string, unknown>();
  return {
    persistent: false,
    invites: createInviteStore(
      createMapStorage(
        () => invites,
        () => {},
        () => invites.clear(),
      ),
    ),
    room: (name) =>
      createMapStorage(
        () => rooms.get(name) ?? new Map(),
        (data) => rooms.set(name, data),
        () => rooms.delete(name),
      ),
    rooms: async () =>
      Array.from(rooms)
        .filter(([, data]) => data.size > 0)
        .map(([name]) => name),
  };
}

/** A room's storage over a map that `read` returns, passed to `write` after every change. */
export function createMapStorage(
  read: () => Map<string, unknown>,
  write: (data: Map<string, unknown>) => void,
  deleteAll: () => void,
): RoomStorage {
  return {
    get: async <T>(key: string) => read().get(key) as T | undefined,
    list: async <T>(prefix: string) =>
      new Map(
        Array.from(read())
          .filter(([key]) => key.startsWith(prefix))
          .sort(([a], [b]) => (a < b ? -1 : 1)) as [string, T][],
      ),
    put: async (entries) => {
      const data = read();
      for (const [key, value] of Object.entries(entries)) {
        data.set(key, value);
      }
      write(data);
    },
    delete: async (keys) => {
      const data = read();
      for (const key of keys) {
        data.delete(key);
      }
      write(data);
    },
    deleteAll: async () => deleteAll(),
  };
}

/** Keeps invites in key-value storage, one key each. */
export function createInviteStore(storage: RoomStorage): InviteStore {
  const key = (id: string) => `invite:${id}`;
  return {
    get: async (id) => (await storage.get<Invite>(key(id))) ?? null,
    list: async () =>
      Array.from((await storage.list<Invite>("invite:")).values()).sort(
        (a, b) => b.created - a.created,
      ),
    put: (invite) => storage.put({ [key(invite.id)]: invite }),
    async delete(id) {
      if ((await storage.get(key(id))) === undefined) {
        return false;
      }
      await storage.delete([key(id)]);
      return true;
    },
  };
}
