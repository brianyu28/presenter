import { isValidRoomName, RelayLimits } from "../protocol/messages";
import { RelayAdmin } from "./admin";
import { LiveRoom, refuseConnection, RelayConnection, RoomExport, RoomSummary } from "./LiveRoom";
import { RelayAuth } from "./RelayAuth";
import { InviteStore, RelayStorage } from "./storage";

export const DEFAULT_RELAY_LIMITS: RelayLimits = {
  controlMessageBytes: 512 * 1024,
  viewerMessageBytes: 8 * 1024,
  viewerMessagesPerSecond: 5,
  logEntries: 50_000,
  viewers: 2_000,
};

/** How long a room's data is kept after its presenter was last connected, unless set otherwise. */
export const DEFAULT_EXPIRE_AFTER = 30 * 24 * 60 * 60 * 1000;

/** How many connections a room takes beyond its viewers: remotes, and ones that haven't joined. */
export const SPARE_CONNECTIONS = 200;

export interface RelayOptions {
  readonly auth: RelayAuth;
  readonly storage: RelayStorage;
  readonly limits?: Partial<RelayLimits>;
  /** Most rooms that can have a presenter connected at once. */
  readonly maxRooms?: number;
  /** How long rooms are kept after their presenter leaves, in milliseconds, or `null` for ever. */
  readonly expireAfter?: number | null;
  /** Where phones can reach the relay, if known, for a connection to it. */
  readonly publicUrl?: (connection: RelayConnection) => string | null;
}

/** What a platform calls as a connection's messages arrive and when it closes. */
export interface ConnectionHandlers {
  message(text: string): void;
  close(): void;
}

interface RoomEntry {
  readonly room: LiveRoom;
  readonly connections: Set<RelayConnection>;
  /** How many requests are using the room, like from the admin page. */
  requests: number;
}

const DEFAULT_MAX_ROOMS = 100;
/** How often to look for expired rooms, in milliseconds. */
const EXPIRY_INTERVAL = 60 * 60 * 1000;

/**
 * A relay that keeps its rooms in one process, like the Node relay. Cloudflare's runs each room in
 * its own Durable Object instead, using `LiveRoom` directly.
 */
export class Relay implements RelayAdmin {
  readonly expireAfter: number | null;
  readonly invites: InviteStore;
  readonly persistent: boolean;
  private readonly options: RelayOptions;
  private readonly limits: RelayLimits;
  /** Rooms that are in use. Others are only in storage. */
  private readonly rooms = new Map<string, RoomEntry>();
  private readonly expiryTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: RelayOptions) {
    this.options = options;
    this.limits = { ...DEFAULT_RELAY_LIMITS, ...options.limits };
    this.invites = options.storage.invites;
    this.persistent = options.storage.persistent;
    this.expireAfter =
      options.expireAfter === undefined ? DEFAULT_EXPIRE_AFTER : options.expireAfter;
    if (this.expireAfter !== null) {
      const expire = () => {
        this.expireRooms().catch((error: unknown) => console.error("Live relay:", error));
      };
      expire();
      this.expiryTimer = setInterval(expire, EXPIRY_INTERVAL);
      // Don't keep a process running just to look for expired rooms
      (this.expiryTimer as { unref?: () => void }).unref?.();
    }
  }

  /**
   * Adds a connection to a room, returning what to call as its messages arrive, or `null` if it was
   * refused, which closes it.
   */
  connect(roomName: string, connection: RelayConnection): ConnectionHandlers | null {
    if (!isValidRoomName(roomName)) {
      refuseConnection(connection, "room-not-found", "That isn't a room's name.");
      return null;
    }
    const entry = this.getEntry(roomName);
    if (entry.connections.size >= this.limits.viewers + SPARE_CONNECTIONS) {
      refuseConnection(connection, "room-full", "This presentation's audience is full.");
      return null;
    }
    entry.connections.add(connection);

    return {
      message: (text) => void entry.room.handleMessage(connection, text),
      close: () => {
        if (entry.connections.delete(connection)) {
          void entry.room.handleClose(connection);
          void this.unload(roomName, entry);
        }
      },
    };
  }

  /** Returns every room with stored data, most recently used first. */
  async listRooms(): Promise<RoomSummary[]> {
    const names = new Set([...(await this.options.storage.rooms()), ...this.rooms.keys()]);
    const summaries: RoomSummary[] = [];
    for (const name of names) {
      try {
        const summary = await this.withRoom(name, (room) => room.summary());
        if (summary !== null) {
          summaries.push(summary);
        }
      } catch {
        // The room logged why it couldn't load, and the others can still be listed
      }
    }
    return summaries.sort((a, b) => b.lastPresenter - a.lastPresenter);
  }

  /** Returns a room's responses and what its audience was shown, or `null` if it has no data. */
  exportRoom(name: string): Promise<RoomExport | null> {
    return this.withRoom(name, (room) => room.export());
  }

  /** Deletes a room's data and disconnects everyone in it, returning whether it had any. */
  deleteRoom(name: string): Promise<boolean> {
    return this.withRoom(name, (room) => room.destroy());
  }

  /** Deletes an invite, and disconnects presenters and remotes from the rooms it opened. */
  async revokeInvite(id: string): Promise<boolean> {
    const isDeleted = await this.invites.delete(id);
    await Promise.all(Array.from(this.rooms.values(), ({ room }) => room.checkOwner()));
    return isDeleted;
  }

  /** Tells every presenter where phones can reach the relay, after that changes. */
  sendAddress(): void {
    for (const { room } of this.rooms.values()) {
      room.sendAddress();
    }
  }

  /** Deletes the data of rooms whose presenters left longer ago than `expireAfter`. */
  async expireRooms(): Promise<string[]> {
    const expired: string[] = [];
    for (const name of await this.options.storage.rooms()) {
      try {
        if (await this.withRoom(name, (room) => room.expireIfDue())) {
          expired.push(name);
        }
      } catch {
        // The room logged why it couldn't load
      }
    }
    return expired;
  }

  /** Closes every connection, and waits until everything they sent is stored. */
  async close(): Promise<void> {
    if (this.expiryTimer !== null) {
      clearInterval(this.expiryTimer);
    }
    const flushed: Promise<void>[] = [];
    for (const { connections, room } of this.rooms.values()) {
      for (const connection of Array.from(connections)) {
        connections.delete(connection);
        void room.handleClose(connection);
        connection.close(1001, "The relay is shutting down.");
      }
      flushed.push(room.flush());
    }
    this.rooms.clear();
    await Promise.allSettled(flushed);
  }

  /** Runs work with a room, loading it if nobody is connected to it. */
  private async withRoom<T>(name: string, work: (room: LiveRoom) => Promise<T>): Promise<T> {
    const entry = this.getEntry(name);
    entry.requests++;
    try {
      return await work(entry.room);
    } finally {
      entry.requests--;
      void this.unload(name, entry);
    }
  }

  private getEntry(name: string): RoomEntry {
    let entry = this.rooms.get(name);
    if (entry === undefined) {
      const connections = new Set<RelayConnection>();
      const { publicUrl } = this.options;
      const room = new LiveRoom({
        name,
        auth: this.options.auth,
        storage: this.options.storage.room(name),
        limits: this.limits,
        expireAfter: this.expireAfter,
        connections: () => connections,
        isRelayFull: () => this.isFull(name),
        ...(publicUrl === undefined ? {} : { publicUrl }),
      });
      entry = { room, connections, requests: 0 };
      this.rooms.set(name, entry);
    }
    return entry;
  }

  /**
   * Whether as many rooms as allowed have a presenter, not counting one room. Rooms without one
   * don't count, since anyone can connect to a room that nobody has opened.
   */
  private isFull(except: string): boolean {
    let count = 0;
    for (const [name, { room }] of this.rooms) {
      if (name !== except && room.hasPresenter()) {
        count++;
      }
    }
    return count >= (this.options.maxRooms ?? DEFAULT_MAX_ROOMS);
  }

  /** Forgets a room that nobody is using, once everything it was sent is stored. */
  private async unload(name: string, entry: RoomEntry): Promise<void> {
    const isUsed = () => entry.connections.size > 0 || entry.requests > 0;
    if (isUsed()) {
      return;
    }
    await entry.room.flush().catch(() => {});
    if (!isUsed() && this.rooms.get(name) === entry) {
      this.rooms.delete(name);
    }
  }
}
