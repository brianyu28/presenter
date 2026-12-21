import { isValidRoomName, RelayLimits } from "../protocol/messages";
import { RelayAdmin } from "./admin";
import { LiveRoom, RelayConnection, RoomExport, RoomSummary } from "./LiveRoom";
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

export interface RelayOptions {
  readonly auth: RelayAuth;
  readonly storage: RelayStorage;
  readonly limits?: Partial<RelayLimits>;
  /** Most rooms that can be open at once. */
  readonly maxRooms?: number;
  /** How long rooms are kept after their presenter leaves, in milliseconds, or `null` for ever. */
  readonly expireAfter?: number | null;
  readonly publicUrl?: () => string | null;
}

/** What a platform calls as a connection's messages arrive and when it closes. */
export interface ConnectionHandlers {
  message(text: string): void;
  close(): void;
}

interface RoomEntry {
  readonly room: LiveRoom;
  readonly connections: Set<RelayConnection>;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_MAX_ROOMS = 100;
/** How long a room with nobody connected stays in memory, in milliseconds. */
const ROOM_IDLE_TIME = 10 * 60 * 1000;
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
      setTimeout(expire, 0);
      this.expiryTimer = setInterval(expire, EXPIRY_INTERVAL);
      // Don't keep a process running just to look for expired rooms
      (this.expiryTimer as { unref?: () => void }).unref?.();
    }
  }

  /**
   * Adds a connection to a room, returning what to call as its messages arrive, or `null` if the
   * room's name isn't valid or the relay is full.
   */
  connect(roomName: string, connection: RelayConnection): ConnectionHandlers | null {
    const entry = this.getEntry(roomName);
    if (entry === null) {
      return null;
    }
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    entry.connections.add(connection);

    return {
      message: (text) => void entry.room.handleMessage(connection, text),
      close: () => {
        if (!entry.connections.delete(connection)) {
          return;
        }
        entry.room.handleClose(connection);
        if (entry.connections.size === 0) {
          this.scheduleUnload(roomName, entry);
        }
      },
    };
  }

  /** Returns every room with stored data, most recently used first. */
  async listRooms(): Promise<RoomSummary[]> {
    const names = new Set([...(await this.options.storage.rooms()), ...this.rooms.keys()]);
    const summaries: RoomSummary[] = [];
    for (const name of names) {
      const summary = await this.withRoom(name, (room) => room.summary());
      if (summary != null) {
        summaries.push(summary);
      }
    }
    return summaries.sort((a, b) => b.lastPresenter - a.lastPresenter);
  }

  /** Returns a room's responses and what its audience was shown, or `null` if it has no data. */
  async exportRoom(name: string): Promise<RoomExport | null> {
    return this.withRoom(name, (room) => room.export());
  }

  /** Deletes a room's data and disconnects everyone in it, returning whether it had any. */
  async deleteRoom(name: string): Promise<boolean> {
    return (await this.withRoom(name, (room) => room.destroy())) === true;
  }

  /** Deletes the data of rooms whose presenters left longer ago than `expireAfter`. */
  async expireRooms(): Promise<string[]> {
    const expired: string[] = [];
    for (const name of await this.options.storage.rooms()) {
      if (await this.withRoom(name, (room) => room.expireIfDue())) {
        expired.push(name);
      }
    }
    return expired;
  }

  /** Closes every connection. */
  close(): void {
    if (this.expiryTimer !== null) {
      clearInterval(this.expiryTimer);
    }
    for (const { connections, idleTimer } of this.rooms.values()) {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
      }
      for (const connection of connections) {
        connection.close(1001, "The relay is shutting down.");
      }
    }
    this.rooms.clear();
  }

  /** Runs work with a room, loading it for a while if nobody is connected to it. */
  private async withRoom<T>(name: string, work: (room: LiveRoom) => Promise<T>): Promise<T | null> {
    const entry = this.getEntry(name, true);
    if (entry === null) {
      return null;
    }
    try {
      return await work(entry.room);
    } finally {
      if (entry.connections.size === 0 && entry.idleTimer === null) {
        this.scheduleUnload(name, entry);
      }
    }
  }

  private getEntry(name: string, ignoreMaxRooms: boolean = false): RoomEntry | null {
    if (!isValidRoomName(name)) {
      return null;
    }
    let entry = this.rooms.get(name);
    if (entry === undefined) {
      if (!ignoreMaxRooms && this.rooms.size >= (this.options.maxRooms ?? DEFAULT_MAX_ROOMS)) {
        return null;
      }
      const connections = new Set<RelayConnection>();
      entry = {
        connections,
        idleTimer: null,
        room: new LiveRoom({
          name,
          auth: this.options.auth,
          storage: this.options.storage.room(name),
          limits: this.limits,
          expireAfter: this.expireAfter,
          connections: () => connections,
          ...(this.options.publicUrl === undefined ? {} : { publicUrl: this.options.publicUrl }),
        }),
      };
      this.rooms.set(name, entry);
    }
    return entry;
  }

  private scheduleUnload(name: string, entry: RoomEntry): void {
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
    }
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (entry.connections.size === 0 && this.rooms.get(name) === entry) {
        this.rooms.delete(name);
      }
    }, ROOM_IDLE_TIME);
    (entry.idleTimer as { unref?: () => void }).unref?.();
  }
}
