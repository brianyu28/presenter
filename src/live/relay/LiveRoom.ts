import {
  InputSpec,
  isValidInputId,
  isValidReaction,
  normalizeResponse,
  QuestionsSpec,
} from "../protocol/inputs";
import { LogEntry, ResponseLog } from "../protocol/log";
import {
  AudienceState,
  ClientMessage,
  CLOSE_CODES,
  FATAL_ERRORS,
  HelloMessage,
  JoinMessage,
  LIVE_PROTOCOL_VERSION,
  LiveAudience,
  LiveErrorCode,
  LiveRole,
  Presence,
  RelayLimits,
  ServerMessage,
} from "../protocol/messages";
import { hashKey, randomToken, RelayAuth } from "./RelayAuth";
import { sanitizeAudience } from "./sanitizeAudience";
import { RoomStorage } from "./storage";

/** What a relay knows about a connection, which platforms keep with it, even while asleep. */
export interface ConnectionInfo {
  readonly role: LiveRole;
  readonly participant: string | null;
  readonly name: string | null;
}

/** A WebSocket, as a platform hands it to a room. */
export interface RelayConnection {
  /** `null` until the connection joins. Platforms keep this, even across hibernation. */
  info: ConnectionInfo | null;
  send(text: string): void;
  close(code: number, reason: string): void;
}

/** A room's data, as the admin page downloads it. */
export interface RoomExport {
  readonly room: string;
  /** When this was downloaded, in milliseconds since 1970. */
  readonly exported: number;
  readonly created: number;
  readonly lastPresenter: number;
  /** What the audience was last shown. */
  readonly audience: AudienceState | null;
  /** Responses, votes and reviews, oldest first. */
  readonly entries: readonly LogEntry[];
}

/** What a relay's admin sees about a room. */
export interface RoomSummary {
  readonly name: string;
  /** When the room was first opened, in milliseconds since 1970. */
  readonly created: number;
  /** When the presenter was last connected, or now if they still are. */
  readonly lastPresenter: number;
  /** When the room's data will be deleted, or `null` if never or while the presenter is here. */
  readonly expires: number | null;
  /** How many responses count, after clears. */
  readonly responses: number;
  /** How many entries its log holds, counting votes and reviews, and the most it can. */
  readonly entries: number;
  readonly maxEntries: number;
  /** About how much it stores, in bytes. */
  readonly bytes: number;
  readonly presence: Presence;
}

export interface LiveRoomOptions {
  readonly name: string;
  readonly auth: RelayAuth;
  readonly storage: RoomStorage;
  readonly limits: RelayLimits;
  /** Every connection to the room, which the platform keeps track of. */
  readonly connections: () => Iterable<RelayConnection>;
  /** Where phones can reach the relay, if known. */
  readonly publicUrl?: () => string | null;
  /**
   * How long after the presenter was last connected the room's data is deleted, in milliseconds,
   * or `null` to keep it until it's deleted by hand.
   */
  readonly expireAfter?: number | null;
  /** Called when the room is opened, the presenter comes or goes, or the room is deleted. */
  readonly onMetaChange?: (meta: RoomMeta | null) => void;
  readonly now?: () => number;
}

export interface RoomMeta {
  readonly epoch: string;
  readonly created: number;
  /** On an open relay, a hash of the room's key. */
  readonly keyHash: string | null;
  readonly lastPresenter: number;
  /** The highest `seq` given out, since entries with higher ones may have been cleared. */
  readonly lastSeq?: number;
  /** Most entries the presenter asked the log to hold. */
  readonly maxEntries?: number;
}

/** How many entries a room's log holds, unless its presenter asks for a different number. */
export const DEFAULT_ROOM_ENTRIES = 10_000;

interface KeptMessage {
  readonly to: LiveAudience;
  readonly data: unknown;
}

/** How long viewers can join after the presenter was last connected. */
const JOIN_WINDOW = 24 * 60 * 60 * 1000;
const MAX_KEPT_CHANNELS = 32;
const CHANNEL_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const PARTICIPANT_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_NAME_LENGTH = 40;
const BROADCAST_DELAY = 250;
/** How many messages a viewer can send at once, before the per-second limit applies. */
const VIEWER_BURST = 10;
/** How many refused messages end a viewer's connection. */
const MAX_REFUSED_MESSAGES = 200;

const AUDIENCES: readonly LiveAudience[] = ["all", "viewers", "remotes", "presenter", "controls"];

/**
 * One talk on a relay: who's connected, what the audience sees, and the response log. Platforms
 * pass it each connection's messages; it checks them, keeps what it needs, and sends the rest on.
 *
 * Rooms can be rebuilt from storage at any time, like when Cloudflare wakes a Durable Object, so
 * everything that matters after a restart is stored as soon as it changes.
 */
export class LiveRoom {
  private readonly options: LiveRoomOptions;
  private readonly now: () => number;
  private loading: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();

  private meta: RoomMeta | null = null;
  private audience: AudienceState | null = null;
  private readonly kept = new Map<string, KeptMessage>();
  private log = new ResponseLog();

  private readonly rates = new WeakMap<RelayConnection, { tokens: number; time: number }>();
  private readonly refusals = new WeakMap<RelayConnection, number>();
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly boardTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: LiveRoomOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  get name(): string {
    return this.options.name;
  }

  /** Handles a message from a connection. Messages are handled one at a time, in order. */
  handleMessage(connection: RelayConnection, text: string): Promise<void> {
    this.queue = this.queue
      .then(() => this.load())
      .then(() => this.receive(connection, text))
      .catch((error) => console.error("Live relay:", error));
    return this.queue;
  }

  /** Handles a connection closing. */
  handleClose(connection: RelayConnection): void {
    const role = connection.info?.role;
    if (role === "presenter") {
      // Queued, since a room that just woke up may not have loaded yet
      const left = this.now();
      void this.enqueue(async () => {
        if (this.meta !== null) {
          await this.saveMeta({ ...this.meta, lastPresenter: left });
          this.options.onMetaChange?.(this.meta);
        }
      });
    }
    if (role !== undefined) {
      this.schedulePresence();
    }
  }

  private load(): Promise<void> {
    this.loading ??= (async () => {
      const { storage } = this.options;
      const [meta, audience, kept, entries] = await Promise.all([
        storage.get<RoomMeta>("meta"),
        storage.get<AudienceState>("audience"),
        storage.list<KeptMessage>("kept:"),
        storage.list<LogEntry>("log:"),
      ]);
      this.meta = meta ?? null;
      this.audience = audience ?? null;
      for (const [key, message] of kept) {
        this.kept.set(key.slice("kept:".length), message);
      }
      this.log = new ResponseLog(Array.from(entries.values()), meta?.lastSeq ?? 0);
    })();
    return this.loading;
  }

  /** The most entries this room's log can hold. */
  private get maxEntries(): number {
    return Math.min(this.meta?.maxEntries ?? DEFAULT_ROOM_ENTRIES, this.options.limits.logEntries);
  }

  /** When the room's data will be deleted, or `null` if never or while the presenter is here. */
  private expiresAt(): number | null {
    const { expireAfter = null } = this.options;
    if (this.meta === null || expireAfter === null || this.hasPresenter()) {
      return null;
    }
    return this.meta.lastPresenter + expireAfter;
  }

  private isExpired(): boolean {
    const expires = this.expiresAt();
    return expires !== null && this.now() >= expires;
  }

  /** When the presenter was last connected, or now if they still are. */
  private lastPresenter(meta: RoomMeta): number {
    return this.hasPresenter() ? this.now() : meta.lastPresenter;
  }

  private saveMeta(meta: RoomMeta): Promise<void> {
    this.meta = meta;
    return this.options.storage.put({ meta });
  }

  /** Returns what the room holds, or `null` if it was never opened. */
  summary(): Promise<RoomSummary | null> {
    return this.enqueue(async () => {
      if (this.meta === null) {
        return null;
      }
      const presence = this.getPresence();
      let bytes = JSON.stringify(this.meta).length + JSON.stringify(this.audience ?? null).length;
      for (const entry of this.log.entries) {
        bytes += JSON.stringify(entry).length;
      }
      for (const message of this.kept.values()) {
        bytes += JSON.stringify(message).length;
      }
      return {
        name: this.name,
        created: this.meta.created,
        lastPresenter: this.lastPresenter(this.meta),
        expires: this.expiresAt(),
        responses: this.log.entries.filter((entry) => entry.kind === "response").length,
        entries: this.log.entries.length,
        maxEntries: this.maxEntries,
        bytes,
        presence,
      };
    });
  }

  /** Returns the room's responses and what the audience was shown, or `null` if never opened. */
  export(): Promise<RoomExport | null> {
    return this.enqueue(async () =>
      this.meta === null
        ? null
        : {
            room: this.name,
            exported: this.now(),
            created: this.meta.created,
            lastPresenter: this.lastPresenter(this.meta),
            audience: this.audience,
            entries: this.log.entries,
          },
    );
  }

  /** Deletes the room's data and disconnects everyone in it, returning whether it had any. */
  destroy(): Promise<boolean> {
    return this.enqueue(() => this.deleteNow());
  }

  /** Deletes the room's data if it has expired, returning whether it did. */
  expireIfDue(): Promise<boolean> {
    return this.enqueue(async () => this.isExpired() && (await this.deleteNow()));
  }

  private async deleteNow(): Promise<boolean> {
    const hadData = this.meta !== null;
    for (const connection of this.options.connections()) {
      connection.info = null;
      connection.close(CLOSE_CODES.refused, "This room was deleted.");
    }
    await this.wipe();
    this.options.onMetaChange?.(null);
    return hadData;
  }

  private async wipe(): Promise<void> {
    for (const timer of this.boardTimers.values()) {
      clearTimeout(timer);
    }
    this.boardTimers.clear();
    await this.options.storage.deleteAll();
    this.meta = null;
    this.audience = null;
    this.kept.clear();
    this.log = new ResponseLog();
  }

  /** Runs work after the room has loaded, in turn with its messages. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => this.load()).then(work);
    this.queue = result.then(
      () => undefined,
      (error) => console.error("Live relay:", error),
    );
    return result;
  }

  private async receive(connection: RelayConnection, text: string): Promise<void> {
    const { info } = connection;
    const limit =
      info === null || info.role === "viewer"
        ? this.options.limits.viewerMessageBytes
        : this.options.limits.controlMessageBytes;
    if (byteLength(text, limit) > limit) {
      this.refuse(connection, "bad-message", "That message is too long.");
      return;
    }

    let message: ClientMessage;
    try {
      message = JSON.parse(text);
    } catch {
      this.refuse(connection, "bad-message", "Messages must be JSON.");
      return;
    }
    if (typeof message !== "object" || message === null || typeof message.type !== "string") {
      this.refuse(connection, "bad-message", "Messages must have a type.");
      return;
    }

    if (info === null) {
      if (message.type !== "join") {
        this.refuse(connection, "bad-message", "Join the room first.");
        return;
      }
      await this.join(connection, message);
      return;
    }

    if (message.type === "ping") {
      send(connection, { type: "pong" });
      return;
    }

    if (info.role === "viewer") {
      if (!this.takeToken(connection)) {
        this.refuse(connection, "too-many-messages", "Slow down a little.");
        return;
      }
      await this.receiveFromViewer(connection, info, message);
    } else {
      await this.receiveFromControl(connection, info, message);
    }
  }

  private async join(connection: RelayConnection, message: JoinMessage): Promise<void> {
    if (message.protocol !== LIVE_PROTOCOL_VERSION) {
      this.refuse(
        connection,
        "unsupported-protocol",
        `This relay speaks version ${LIVE_PROTOCOL_VERSION} of the live protocol; update Presenter.js on the relay or the deck so they match.`,
      );
      return;
    }

    switch (message.role) {
      case "presenter":
        await this.joinAsPresenter(connection, message);
        return;
      case "remote":
        await this.joinAsRemote(connection, message);
        return;
      case "viewer":
        this.joinAsViewer(connection, message);
        return;
      default:
        this.refuse(connection, "bad-message", "Join as a presenter, remote or viewer.");
    }
  }

  private async joinAsPresenter(connection: RelayConnection, message: JoinMessage): Promise<void> {
    const { auth } = this.options;
    // A room that expired before it was cleaned up starts over
    if (this.isExpired()) {
      await this.wipe();
    }
    const credential = message.credential ?? { key: "" };
    let key: string | null;

    if (auth.derivesKeys) {
      const result = await auth.claim(this.name, credential);
      if (!result.allowed) {
        this.refuse(
          connection,
          "not-allowed",
          "That relay secret, invite or room key isn't valid.",
        );
        return;
      }
      key = result.key;
    } else {
      // On an open relay, the first presenter to open a room holds it, through a key made then
      const keyHash = this.meta?.keyHash ?? null;
      if ("key" in credential && keyHash !== null && (await hashKey(credential.key)) === keyHash) {
        key = credential.key;
      } else if (keyHash === null || (await auth.claim(this.name, credential)).allowed) {
        key = randomToken();
      } else {
        this.refuse(connection, "not-allowed", "Someone else has opened a room with this name.");
        return;
      }
    }

    const { maxEntries } = message;
    await this.saveMeta({
      epoch: this.meta?.epoch ?? randomToken(8),
      created: this.meta?.created ?? this.now(),
      keyHash: auth.derivesKeys || key === null ? null : await hashKey(key),
      lastPresenter: this.now(),
      lastSeq: this.log.lastSeq,
      ...(typeof maxEntries === "number" && Number.isInteger(maxEntries) && maxEntries > 0
        ? { maxEntries }
        : {}),
    });
    this.options.onMetaChange?.(this.meta);

    // Only one presenter at a time: a reloaded laptop replaces its old connection
    for (const other of this.options.connections()) {
      if (other !== connection && other.info?.role === "presenter") {
        other.info = null;
        other.close(CLOSE_CODES.replaced, "Another presenter connection replaced this one.");
      }
    }

    connection.info = { role: "presenter", participant: null, name: null };
    send(connection, this.hello("presenter", key ?? undefined));
    send(connection, { type: "log", entries: this.log.entries, reset: true });
    this.schedulePresence();
  }

  private async joinAsRemote(connection: RelayConnection, message: JoinMessage): Promise<void> {
    const { auth } = this.options;
    const key = typeof message.key === "string" ? message.key : "";
    const isValid =
      this.meta !== null &&
      (auth.derivesKeys
        ? await auth.isRoomKey(this.name, key)
        : this.meta.keyHash !== null && (await hashKey(key)) === this.meta.keyHash);
    if (!isValid) {
      this.refuse(connection, "not-allowed", "This remote's link is out of date. Scan it again.");
      return;
    }

    connection.info = { role: "remote", participant: null, name: null };
    send(connection, this.hello("remote"));
    send(connection, { type: "log", entries: this.log.entries, reset: true });
    this.sendAudience(connection, "remote");
    this.schedulePresence();
  }

  private joinAsViewer(connection: RelayConnection, message: JoinMessage): void {
    if (this.meta === null || this.now() - this.lastPresenter(this.meta) > JOIN_WINDOW) {
      this.refuse(connection, "room-not-found", "This talk hasn't started, or has ended.");
      return;
    }
    if (this.count("viewer") >= this.options.limits.viewers) {
      this.refuse(connection, "room-full", "This talk is full.");
      return;
    }
    const participant = message.participant;
    if (typeof participant !== "string" || !PARTICIPANT_PATTERN.test(participant)) {
      this.refuse(connection, "bad-message", "Viewers need a participant id.");
      return;
    }

    connection.info = { role: "viewer", participant, name: cleanName(message.name) };
    send(connection, this.hello("viewer"));
    this.sendAudience(connection, "viewer");
    send(connection, { type: "mine", responses: this.log.responsesBy(participant) });
    for (const input of this.publicQuestions()) {
      send(connection, this.boardMessage(input, participant));
    }
    this.schedulePresence();
  }

  private async receiveFromControl(
    connection: RelayConnection,
    info: ConnectionInfo,
    message: ClientMessage,
  ): Promise<void> {
    switch (message.type) {
      case "publish": {
        const { channel, to, data, keep } = message;
        if (typeof channel !== "string" || !CHANNEL_PATTERN.test(channel)) {
          this.refuse(connection, "bad-message", "Channel names are short lowercase words.");
          return;
        }
        if (!AUDIENCES.includes(to)) {
          this.refuse(connection, "bad-message", "That isn't someone to publish to.");
          return;
        }
        if (keep === true) {
          if (!this.kept.has(channel) && this.kept.size >= MAX_KEPT_CHANNELS) {
            this.refuse(connection, "bad-message", "Too many channels are kept.");
            return;
          }
          const kept: KeptMessage = { to, data };
          this.kept.set(channel, kept);
          await this.options.storage.put({ [`kept:${channel}`]: kept });
        }
        this.broadcast(
          { type: "message", channel, data },
          (role) => isAudience(role, to),
          connection,
        );
        return;
      }
      case "audience": {
        if (info.role !== "presenter") {
          return;
        }
        const audience = sanitizeAudience(message.audience);
        if (audience === null) {
          this.refuse(connection, "bad-message", "That isn't a valid audience state.");
          return;
        }
        this.audience = audience;
        await this.options.storage.put({ audience });
        this.broadcast({ type: "audience", audience }, (role) => role !== "presenter");
        this.scheduleBoards();
        return;
      }
      case "review": {
        const { entry, approved, answered, featured } = message;
        if (typeof entry !== "number" || !this.log.hasResponse(entry)) {
          return;
        }
        await this.append({
          kind: "review",
          entry,
          ...(typeof approved === "boolean" ? { approved } : {}),
          ...(typeof answered === "boolean" ? { answered } : {}),
          ...(typeof featured === "boolean" ? { featured } : {}),
        });
        const input = this.log.inputOf(entry);
        if (input !== null) {
          this.scheduleBoard(input);
        }
        return;
      }
      case "clear": {
        const { input } = message;
        if (input !== null && !isValidInputId(input)) {
          return;
        }
        await this.append({ kind: "clear", input }, true);
        await this.compact();
        for (const [viewer, participant] of this.viewers()) {
          send(viewer, { type: "mine", responses: this.log.responsesBy(participant) });
        }
        this.scheduleBoards();
        return;
      }
      case "restore": {
        // Only a relay that lost the log can take one back, so that nothing is overwritten
        if (info.role !== "presenter" || this.log.entries.length > 0) {
          return;
        }
        const entries = Array.isArray(message.entries) ? message.entries : [];
        const restored = new ResponseLog();
        for (const entry of entries) {
          if (isLogEntry(entry)) {
            restored.add(entry);
          }
        }
        restored.compact();
        this.log = new ResponseLog(restored.entries.slice(0, this.maxEntries), restored.lastSeq);
        await this.options.storage.put(
          Object.fromEntries(this.log.entries.map((entry) => [logKey(entry.seq), entry])),
        );
        if (this.meta !== null) {
          await this.saveMeta({ ...this.meta, lastSeq: this.log.lastSeq });
        }
        this.broadcast(
          { type: "log", entries: this.log.entries, reset: true },
          (role) => role === "remote",
        );
        return;
      }
      default:
        // Ignore messages this relay doesn't know, from newer clients
        return;
    }
  }

  /**
   * Deletes cleared responses, their votes and reviews, and the clears themselves. Clients already
   * applied the clear, and get the shorter log next time they join.
   */
  private async compact(): Promise<void> {
    const removed = this.log.compact();
    if (removed.length === 0 || this.meta === null) {
      return;
    }
    // Numbers aren't reused, even if the latest entries were removed
    await this.saveMeta({ ...this.meta, lastSeq: this.log.lastSeq });
    await this.options.storage.delete(removed.map((entry) => logKey(entry.seq)));
  }

  /** A viewer's name, for their responses. Talks that don't ask for names don't keep them. */
  private nameOf(info: ConnectionInfo): string | null {
    return this.audience?.names === "off" ? null : info.name;
  }

  private async receiveFromViewer(
    connection: RelayConnection,
    info: ConnectionInfo,
    message: ClientMessage,
  ): Promise<void> {
    const participant = info.participant ?? "";

    switch (message.type) {
      case "respond": {
        const input = this.openInput(message.input);
        if (input === null || input.kind === "reactions") {
          this.refuse(connection, "input-closed", "That question has closed.");
          return;
        }
        if (this.audience?.names === "required" && info.name === null) {
          this.refuse(connection, "name-required", "Add your name before answering.");
          return;
        }
        const value = normalizeResponse(input, message.value);
        if (value === null) {
          this.refuse(connection, "invalid-response", "That answer isn't one this input takes.");
          return;
        }
        if (
          !(await this.append({
            kind: "response",
            input: input.id,
            participant,
            name: this.nameOf(info),
            value,
          }))
        ) {
          this.refuse(connection, "log-full", "This talk can't take more answers.");
          return;
        }
        send(connection, { type: "received", input: input.id });
        if (input.kind === "questions" && input.public) {
          this.scheduleBoard(input.id);
        }
        return;
      }
      case "vote": {
        const entry = message.entry;
        const inputId = typeof entry === "number" ? this.log.inputOf(entry) : null;
        const input = inputId === null ? null : this.openInput(inputId);
        if (input === null || input.kind !== "questions" || !input.public) {
          this.refuse(connection, "input-closed", "Questions have closed.");
          return;
        }
        if (!(await this.append({ kind: "vote", participant, entry, up: message.up === true }))) {
          this.refuse(connection, "log-full", "This talk can't take more votes.");
          return;
        }
        this.scheduleBoard(input.id);
        return;
      }
      case "react": {
        const input = this.openInput(message.input);
        if (input === null || input.kind !== "reactions") {
          this.refuse(connection, "input-closed", "Reactions have closed.");
          return;
        }
        if (!isValidReaction(input, message.emoji)) {
          this.refuse(connection, "invalid-response", "That reaction isn't one this talk takes.");
          return;
        }
        const reaction = {
          input: input.id,
          emoji: message.emoji,
          participant,
          name: this.nameOf(info),
          time: this.now(),
        };
        this.broadcast({ type: "reaction", reaction }, (role) => role !== "viewer");
        if (input.public) {
          this.broadcast(
            { type: "reacted", input: input.id, emoji: message.emoji },
            (role) => role === "viewer",
            connection,
          );
        }
        return;
      }
      case "rename": {
        connection.info = { ...info, name: cleanName(message.name) };
        return;
      }
      default:
        return;
    }
  }

  /**
   * Adds an entry to the log and sends it to the presenter and remotes. Unless `isAlwaysAllowed`
   * is set, as for clears, which make room, a full log refuses it.
   */
  private async append(
    entry: DistributiveOmit<LogEntry, "seq" | "time">,
    isAlwaysAllowed: boolean = false,
  ): Promise<boolean> {
    if (!isAlwaysAllowed && this.log.entries.length >= this.maxEntries) {
      return false;
    }
    const full = { ...entry, seq: this.log.lastSeq + 1, time: this.now() } as LogEntry;
    this.log.add(full);
    await this.options.storage.put({ [logKey(full.seq)]: full });
    this.broadcast({ type: "log", entries: [full], reset: false }, (role) => role !== "viewer");
    return true;
  }

  private hello(role: LiveRole, key?: string): HelloMessage {
    return {
      type: "hello",
      protocol: LIVE_PROTOCOL_VERSION,
      role,
      room: this.name,
      epoch: this.meta?.epoch ?? "",
      ...(key === undefined ? {} : { key }),
      publicUrl: this.options.publicUrl?.() ?? null,
      limits: { ...this.options.limits, logEntries: this.maxEntries },
    };
  }

  /** Sends a newcomer what the audience sees, and the latest message on their kept channels. */
  private sendAudience(connection: RelayConnection, role: LiveRole): void {
    if (this.audience !== null) {
      send(connection, { type: "audience", audience: this.audience });
    }
    for (const [channel, { to, data }] of this.kept) {
      if (isAudience(role, to)) {
        send(connection, { type: "message", channel, data });
      }
    }
  }

  private openInput(id: unknown): InputSpec | null {
    return this.audience?.inputs.find((input) => input.id === id) ?? null;
  }

  /** Open inputs whose questions viewers see. */
  private publicQuestions(): PublicQuestions[] {
    return (this.audience?.inputs ?? []).filter(
      (input): input is PublicQuestions => input.kind === "questions" && input.public,
    );
  }

  /** Joined viewers, with their participant ids. */
  private *viewers(): Iterable<[RelayConnection, string]> {
    for (const connection of this.options.connections()) {
      if (connection.info?.role === "viewer" && connection.info.participant !== null) {
        yield [connection, connection.info.participant];
      }
    }
  }

  private hasPresenter(): boolean {
    return this.count("presenter") > 0;
  }

  private count(role: LiveRole): number {
    let count = 0;
    for (const connection of this.options.connections()) {
      if (connection.info?.role === role) {
        count++;
      }
    }
    return count;
  }

  /** Sends a message to every joined connection whose role is included, other than `except`. */
  private broadcast(
    message: ServerMessage,
    include: (role: LiveRole) => boolean,
    except?: RelayConnection,
  ): void {
    const text = JSON.stringify(message);
    for (const connection of this.options.connections()) {
      if (connection !== except && connection.info !== null && include(connection.info.role)) {
        connection.send(text);
      }
    }
  }

  /** Tells the presenter and remotes who's here, at most a few times a second. */
  private schedulePresence(): void {
    if (this.presenceTimer !== null) {
      return;
    }
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null;
      this.broadcast(
        { type: "presence", presence: this.getPresence() },
        (role) => role !== "viewer",
      );
    }, BROADCAST_DELAY);
  }

  private getPresence(): Presence {
    return {
      presenter: this.hasPresenter(),
      remotes: this.count("remote"),
      viewers: this.count("viewer"),
    };
  }

  private scheduleBoards(): void {
    for (const input of this.publicQuestions()) {
      this.scheduleBoard(input.id);
    }
  }

  /** Sends each viewer their view of a public list of questions, at most a few times a second. */
  private scheduleBoard(inputId: string): void {
    if (this.boardTimers.has(inputId)) {
      return;
    }
    this.boardTimers.set(
      inputId,
      setTimeout(() => {
        this.boardTimers.delete(inputId);
        const input = this.publicQuestions().find((open) => open.id === inputId);
        if (input === undefined) {
          return;
        }
        for (const [viewer, participant] of this.viewers()) {
          send(viewer, this.boardMessage(input, participant));
        }
      }, BROADCAST_DELAY),
    );
  }

  private boardMessage(input: PublicQuestions, participant: string): ServerMessage {
    return {
      type: "board",
      input: input.id,
      items: this.log.board(input.id, participant, input.moderated),
    };
  }

  private takeToken(connection: RelayConnection): boolean {
    const now = this.now();
    const rate = this.options.limits.viewerMessagesPerSecond;
    const bucket = this.rates.get(connection) ?? { tokens: VIEWER_BURST, time: now };
    bucket.tokens = Math.min(VIEWER_BURST, bucket.tokens + ((now - bucket.time) / 1000) * rate);
    bucket.time = now;
    this.rates.set(connection, bucket);
    if (bucket.tokens < 1) {
      return false;
    }
    bucket.tokens -= 1;
    return true;
  }

  private refuse(connection: RelayConnection, code: LiveErrorCode, message: string): void {
    send(connection, { type: "error", code, message });
    if (FATAL_ERRORS.has(code)) {
      connection.info = null;
      connection.close(CLOSE_CODES.refused, message.slice(0, 120));
      return;
    }
    const refusals = (this.refusals.get(connection) ?? 0) + 1;
    this.refusals.set(connection, refusals);
    if (refusals > MAX_REFUSED_MESSAGES) {
      connection.close(CLOSE_CODES.refused, "Too many refused messages.");
    }
  }
}

type PublicQuestions = InputSpec & QuestionsSpec;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function send(connection: RelayConnection, message: ServerMessage): void {
  connection.send(JSON.stringify(message));
}

function isAudience(role: LiveRole, to: LiveAudience): boolean {
  switch (to) {
    case "all":
      return true;
    case "viewers":
      return role === "viewer";
    case "remotes":
      return role === "remote";
    case "presenter":
      return role === "presenter";
    case "controls":
      return role === "presenter" || role === "remote";
  }
}

function cleanName(name: unknown): string | null {
  if (typeof name !== "string") {
    return null;
  }
  const cleaned = name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

/** Log keys sort in order of `seq`. */
function logKey(seq: number): string {
  return `log:${String(seq).padStart(10, "0")}`;
}

const LOG_KINDS: ReadonlySet<unknown> = new Set(["response", "review", "vote", "clear"]);

function isLogEntry(value: unknown): value is LogEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Partial<LogEntry>;
  return (
    typeof entry.seq === "number" && typeof entry.time === "number" && LOG_KINDS.has(entry.kind)
  );
}

const encoder = new TextEncoder();

/** Returns a string's length in UTF-8 bytes, or a lower bound when that's within `limit`. */
function byteLength(text: string, limit: number): number {
  // Every character takes at most 3 bytes, so short strings needn't be measured
  return text.length * 3 <= limit ? text.length : encoder.encode(text).length;
}
