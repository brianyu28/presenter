import { InputSpec } from "../protocol/inputs";
import { LogEntry, ResponseLog } from "../protocol/log";
import { AudienceState, LiveAudience, ReactionTotals } from "../protocol/messages";
import { ReactionCounts } from "./ReactionCounts";
import { randomToken, RoomOwner } from "./RelayAuth";
import { restoreLog } from "./restoreLog";
import { RoomStorage } from "./storage";

/** The version of what rooms store, to raise if it changes in a way older relays can't read. */
export const STORAGE_VERSION = 1;

export interface RoomMeta {
  readonly version: number;
  readonly epoch: string;
  readonly created: number;
  /** Whose the room is, who decides whether its key works. */
  readonly owner: RoomOwner;
  /**
   * What remotes join with, and what lets the presenter back in without a credential. It's kept as
   * it is so that the presenter gets the same one on another computer, and remotes' links still work.
   */
  readonly key: string;
  readonly lastPresenter: number;
  /** The highest `seq` given out, since entries with higher ones may have been cleared. */
  readonly lastSeq?: number;
  /** Most entries the presenter asked the log to hold. */
  readonly maxEntries?: number;
  /** Whether a presenter gave back responses that the relay had lost, which only works once. */
  readonly restored?: boolean;
}

/**
 * Makes rooms that were stored before they had owners ones that nobody has now, so that whoever has
 * the relay's secret can take them over.
 */
function addOwner(meta: RoomMeta): RoomMeta {
  return meta.version === undefined
    ? {
        ...meta,
        version: STORAGE_VERSION,
        owner: { type: "secret", fingerprint: "" },
        key: randomToken(),
      }
    : meta;
}

/** How many entries a room's log holds, unless its presenter asks for a different number. */
export const DEFAULT_ROOM_ENTRIES = 10_000;

/** The latest message on a channel, for whoever joins later. */
export interface KeptMessage {
  readonly to: LiveAudience;
  readonly data: unknown;
}

const MAX_KEPT_CHANNELS = 32;
/** How long to wait before looking again for entries to remove from a full log. */
const COMPACT_INTERVAL = 1000;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** What a room remembers. Everything is stored as soon as it changes, except reactions. */
export class RoomData {
  meta: RoomMeta | null = null;
  /** What the audience sees. */
  audience: AudienceState | null = null;
  readonly kept = new Map<string, KeptMessage>();
  log = new ResponseLog();
  readonly reactions = new ReactionCounts();
  /** Inputs where only each viewer's latest response counts. */
  private singleInputs = new Set<string>();
  private loading: Promise<void> | null = null;
  private lastCompact = -Infinity;
  private wasFull = false;

  constructor(
    private readonly name: string,
    private readonly storage: RoomStorage,
    /** The most entries that the relay lets a log hold. */
    private readonly mostEntries: number,
    private readonly now: () => number,
  ) {}

  /** Reads what's stored, the first time it's called. */
  load(): Promise<void> {
    this.loading ??= this.read().catch((error: unknown) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  private async read(): Promise<void> {
    const { storage } = this;
    const [meta, audience, singleInputs, reactions, kept, entries] = await Promise.all([
      storage.get<RoomMeta>("meta"),
      storage.get<AudienceState>("audience"),
      storage.get<string[]>("single-inputs"),
      storage.get<ReactionTotals>("reactions"),
      storage.list<KeptMessage>("kept:"),
      storage.list<LogEntry>("log:"),
    ]);
    if (meta !== undefined && meta.version > STORAGE_VERSION) {
      throw new Error(`The room ${this.name} was stored by a newer version of Presenter.js.`);
    }
    this.meta = meta === undefined ? null : addOwner(meta);
    this.audience = audience ?? null;
    this.singleInputs = new Set(singleInputs);
    this.reactions.addTotals(reactions);
    for (const [key, message] of kept) {
      this.kept.set(key.slice("kept:".length), message);
    }
    this.log = new ResponseLog(Array.from(entries.values()), meta?.lastSeq ?? 0);
  }

  /** The most entries this room's log can hold. */
  get maxEntries(): number {
    return Math.min(this.meta?.maxEntries ?? DEFAULT_ROOM_ENTRIES, this.mostEntries);
  }

  saveMeta(meta: RoomMeta): Promise<void> {
    this.meta = meta;
    return this.storage.put({ meta });
  }

  async saveAudience(audience: AudienceState): Promise<void> {
    this.audience = audience;
    await this.storage.put({ audience });
    await this.noteSingleInputs(audience.inputs);
  }

  /** Keeps the latest message on a channel, returning whether there was room to. */
  async keep(channel: string, message: KeptMessage): Promise<boolean> {
    if (!this.kept.has(channel) && this.kept.size >= MAX_KEPT_CHANNELS) {
      return false;
    }
    this.kept.set(channel, message);
    await this.storage.put({ [`kept:${channel}`]: message });
    return true;
  }

  /** Adds an entry to the log and returns it. */
  async append(entry: DistributiveOmit<LogEntry, "seq" | "time">): Promise<LogEntry> {
    const full = { ...entry, seq: this.log.lastSeq + 1, time: this.now() } as LogEntry;
    this.log.add(full);
    await this.storage.put({ [logKey(full.seq)]: full });
    return full;
  }

  async saveReactions(): Promise<void> {
    // The room may have been deleted since
    if (this.meta !== null) {
      await this.storage.put({ reactions: this.reactions.totals() });
    }
  }

  /** Remembers which inputs take one answer from each viewer, to know which answers were replaced. */
  private async noteSingleInputs(inputs: readonly InputSpec[]): Promise<void> {
    let isChanged = false;
    for (const { id, kind, allowMultiple } of inputs) {
      const isSingle = kind !== "reactions" && !allowMultiple;
      if (isSingle !== this.singleInputs.has(id)) {
        isChanged = true;
        if (isSingle) {
          this.singleInputs.add(id);
        } else {
          this.singleInputs.delete(id);
        }
      }
    }
    if (isChanged) {
      await this.storage.put({ "single-inputs": Array.from(this.singleInputs) });
    }
  }

  /** Deletes entries that no longer matter, returning whether there were any. */
  async compact(): Promise<boolean> {
    const removed = this.log.compact((input) => this.singleInputs.has(input));
    if (removed.length === 0 || this.meta === null) {
      return false;
    }
    // Numbers aren't reused, even if the latest entries were removed
    await this.saveMeta({ ...this.meta, lastSeq: this.log.lastSeq });
    await this.storage.delete(removed.map((entry) => logKey(entry.seq)));
    return true;
  }

  /** Whether the log was too full for an entry, and nothing has made room since. */
  get isFull(): boolean {
    return this.wasFull && this.log.entries.length >= this.maxEntries;
  }

  /** Whether the log can take another entry, after making room if it's full and that can help. */
  async hasRoom(): Promise<boolean> {
    const isFull = () => this.log.entries.length >= this.maxEntries;
    const now = this.now();
    this.wasFull = isFull();
    // Looking reads the whole log, which would be slow to do for every message
    if (this.wasFull && now - this.lastCompact >= COMPACT_INTERVAL) {
      this.lastCompact = now;
      await this.compact();
      this.wasFull = isFull();
    }
    return !this.wasFull;
  }

  /** Takes back a log that the relay lost, returning whether it did, since that only works once. */
  async restore(entries: readonly unknown[], reactions: unknown): Promise<boolean> {
    const { meta } = this;
    if (meta === null || meta.restored === true) {
      return false;
    }
    const before = this.log.entries;
    this.log = restoreLog(entries, this.log, this.mostEntries, (input) =>
      this.singleInputs.has(input),
    );
    this.reactions.addTotals(reactions);
    const stored = new Map(this.log.entries.map((entry) => [logKey(entry.seq), entry]));
    await this.storage.put(Object.fromEntries(stored));
    await this.storage.delete(
      before.map((entry) => logKey(entry.seq)).filter((key) => !stored.has(key)),
    );
    await this.saveMeta({ ...meta, lastSeq: this.log.lastSeq, restored: true });
    await this.saveReactions();
    return true;
  }

  /** Deletes everything. */
  async wipe(): Promise<void> {
    await this.storage.deleteAll();
    this.meta = null;
    this.audience = null;
    this.kept.clear();
    this.log = new ResponseLog();
    this.reactions.clear(null);
    this.singleInputs.clear();
  }

  /** Returns how many responses there are, and about how much everything takes up, in bytes. */
  measure(): { responses: number; bytes: number } {
    let bytes = JSON.stringify([this.meta, this.audience, this.reactions.totals()]).length;
    let responses = 0;
    const answered = new Set<string>();
    for (const entry of this.log.entries) {
      bytes += JSON.stringify(entry).length;
      if (entry.kind === "response") {
        const answer = `${entry.input} ${entry.participant}`;
        if (!this.singleInputs.has(entry.input) || !answered.has(answer)) {
          responses++;
          answered.add(answer);
        }
      }
    }
    for (const message of this.kept.values()) {
      bytes += JSON.stringify(message).length;
    }
    return { responses, bytes };
  }
}

/** Log keys sort in order of `seq`. */
function logKey(seq: number): string {
  return `log:${String(seq).padStart(10, "0")}`;
}
