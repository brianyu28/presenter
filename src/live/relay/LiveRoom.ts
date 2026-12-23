import { InputSpec, isValidInputId, isValidReaction, normalizeResponse } from "../protocol/inputs";
import { LogEntry, ResponseLog } from "../protocol/log";
import {
  AudienceState,
  ClientMessage,
  CLOSE_CODES,
  ErrorSubject,
  FATAL_ERRORS,
  HelloMessage,
  isSupportedProtocol,
  JoinMessage,
  LIVE_PROTOCOL_VERSION,
  LiveAudience,
  LiveErrorCode,
  LiveRole,
  Presence,
  ReactionTotals,
  RelayLimits,
  ServerMessage,
} from "../protocol/messages";
import { PublicQuestions, QuestionBoards } from "./QuestionBoards";
import { ReactionCounts } from "./ReactionCounts";
import { isRoomKey, randomToken, RelayAuth, RoomOwner, safeEqual } from "./RelayAuth";
import { restoreLog } from "./restoreLog";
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
  /** How many of each reaction arrived, by input. */
  readonly reactions: ReactionTotals;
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
  /** How many responses there are, counting only the latest where viewers give one. */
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
  /** Where phones can reach the relay, if known, for a connection to it. */
  readonly publicUrl?: (connection: RelayConnection) => string | null;
  /** Whether the relay has as many presenters as it takes, other than this room's. */
  readonly isRelayFull?: () => boolean;
  /**
   * How long after the presenter was last connected the room's data is deleted, in milliseconds,
   * or `null` to keep it until it's deleted by hand.
   */
  readonly expireAfter?: number | null;
  /** Called when the room is opened, the presenter comes or goes, or the room is deleted. */
  readonly onMetaChange?: (meta: RoomMeta | null) => void;
  readonly now?: () => number;
}

/** The version of what rooms store, to raise if it changes in a way older relays can't read. */
const STORAGE_VERSION = 1;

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

interface KeptMessage {
  readonly to: LiveAudience;
  readonly data: unknown;
}

/** What a presenter has sent so far of a log that the relay lost. */
interface Restore {
  readonly entries: unknown[];
  reactions: unknown;
  size: number;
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
/** How many questions a viewer can have waiting for an answer, on one input. */
const MAX_WAITING_QUESTIONS = 20;
/** The longest log a presenter can give back, in characters of JSON. */
const MAX_RESTORE_SIZE = 32 * 1024 * 1024;
/** How long to wait before looking again for entries to remove from a full log. */
const COMPACT_INTERVAL = 1000;
/** Reactions come in bursts, so their totals are stored at most this often. */
const REACTIONS_SAVE_DELAY = 2000;

const AUDIENCES: readonly LiveAudience[] = ["all", "viewers", "remotes", "presenter", "controls"];

/**
 * One presentation on a relay: who's connected, what the audience sees, and the response log.
 * Platforms pass it each connection's messages; it checks them, keeps what it needs, and sends the
 * rest on.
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
  private readonly reactions = new ReactionCounts();
  /** Inputs where only each viewer's latest response counts. */
  private singleInputs = new Set<string>();
  private readonly boards = new QuestionBoards();

  /** Connections that the room closed, whose last messages may still arrive. */
  private readonly ended = new WeakSet<RelayConnection>();
  private readonly rates = new WeakMap<RelayConnection, { tokens: number; time: number }>();
  private readonly refusals = new WeakMap<RelayConnection, number>();
  private readonly restores = new WeakMap<RelayConnection, Restore>();
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private reactionsTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly boardTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private lastCompact = -Infinity;

  constructor(options: LiveRoomOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  get name(): string {
    return this.options.name;
  }

  /** Handles a message from a connection. Messages are handled one at a time, in order. */
  handleMessage(connection: RelayConnection, text: string): Promise<void> {
    return this.enqueue(() => this.receive(connection, text)).catch(() => {
      // Its client is still waiting to hear whether it joined, so it can try again instead
      if (connection.info === null) {
        this.end(connection, 1011, "Something went wrong.");
      }
    });
  }

  /** Handles a connection closing, after the messages it sent before that. */
  handleClose(connection: RelayConnection): Promise<void> {
    const left = this.now();
    return this.enqueue(async () => {
      const role = connection.info?.role;
      this.ended.add(connection);
      connection.info = null;
      if (role === undefined) {
        return;
      }
      this.schedulePresence();
      if (role === "presenter" && this.meta !== null) {
        await this.saveMeta({ ...this.meta, lastPresenter: left });
        this.options.onMetaChange?.(this.meta);
      }
    }).catch(() => {});
  }

  /** Stores anything that isn't yet, after handling everything so far. */
  flush(): Promise<void> {
    return this.enqueue(async () => {
      if (this.reactionsTimer !== null) {
        await this.saveReactions();
      }
    });
  }

  private load(): Promise<void> {
    this.loading ??= this.read().catch((error: unknown) => {
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  private async read(): Promise<void> {
    const { storage } = this.options;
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
      return {
        name: this.name,
        created: this.meta.created,
        lastPresenter: this.lastPresenter(this.meta),
        expires: this.expiresAt(),
        responses,
        entries: this.log.entries.length,
        maxEntries: this.maxEntries,
        bytes,
        presence: this.getPresence(),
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
            reactions: this.reactions.totals(),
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

  /** Disconnects the presenter and remotes if whose room it is may no longer open it. */
  checkOwner(): Promise<void> {
    return this.enqueue(async () => {
      if (this.meta === null || (await this.options.auth.isAllowed(this.meta.owner))) {
        return;
      }
      for (const connection of this.options.connections()) {
        if (connection.info !== null && connection.info.role !== "viewer") {
          this.refuse(connection, "not-allowed", "The invite that opened this room was revoked.");
        }
      }
      this.schedulePresence();
    });
  }

  private async deleteNow(): Promise<boolean> {
    const hadData = this.meta !== null;
    for (const connection of this.options.connections()) {
      const role = connection.info?.role;
      // Viewers can keep trying, in case it's opened again, but the others' key is gone
      const code =
        role === "presenter"
          ? "room-deleted"
          : role === "remote"
            ? "not-allowed"
            : "room-not-found";
      this.refuse(
        connection,
        code,
        role === "presenter"
          ? "This room and its responses were deleted. To start a new one, go live again."
          : "This room was deleted.",
      );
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
    if (this.reactionsTimer !== null) {
      clearTimeout(this.reactionsTimer);
      this.reactionsTimer = null;
    }
    await this.options.storage.deleteAll();
    this.meta = null;
    this.audience = null;
    this.kept.clear();
    this.log = new ResponseLog();
    this.reactions.clear(null);
    this.singleInputs.clear();
    this.boards.forget();
  }

  /** Runs work after the room has loaded, in turn with its messages. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => this.load()).then(work);
    this.queue = result.then(
      () => undefined,
      (error: unknown) => console.error("Live relay:", error),
    );
    return result;
  }

  private async receive(connection: RelayConnection, text: string): Promise<void> {
    if (this.ended.has(connection)) {
      return;
    }
    const { info } = connection;
    const limit =
      info === null || info.role === "viewer"
        ? this.options.limits.viewerMessageBytes
        : this.options.limits.controlMessageBytes;
    if (byteLength(text, limit) > limit) {
      this.refuse(connection, "bad-message", "That message is too long.");
      return;
    }

    if (info?.role === "viewer" && !this.takeToken(connection)) {
      this.refuse(connection, "too-many-messages", "Slow down a little.", subjectOf(text));
      return;
    }

    const message = parseMessage(text);
    if (message === null) {
      this.refuse(connection, "bad-message", "Messages must be JSON, with a type.");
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
    } else if (info.role === "viewer") {
      await this.receiveFromViewer(connection, info, message);
    } else {
      await this.receiveFromControl(connection, info, message, text.length);
    }
  }

  private async join(connection: RelayConnection, message: JoinMessage): Promise<void> {
    if (!isSupportedProtocol(message.protocol)) {
      this.refuse(
        connection,
        "unsupported-protocol",
        `This relay speaks version ${LIVE_PROTOCOL_VERSION} of the live protocol, which is too new for the presentation. Update Presenter.js there.`,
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
    // A room that expired before it was cleaned up starts over
    if (this.isExpired()) {
      await this.wipe();
    }
    const access = await this.openAs(message);
    if (access === null) {
      this.refuse(connection, "not-allowed", this.whyNotOpened(message));
      return;
    }
    if (this.options.isRelayFull?.()) {
      this.refuse(connection, "relay-full", "Too many presentations are live on this relay.");
      return;
    }

    const { maxEntries } = message;
    await this.saveMeta({
      version: STORAGE_VERSION,
      epoch: this.meta?.epoch ?? randomToken(8),
      created: this.meta?.created ?? this.now(),
      ...access,
      lastPresenter: this.now(),
      lastSeq: this.log.lastSeq,
      ...(typeof maxEntries === "number" && Number.isInteger(maxEntries) && maxEntries > 0
        ? { maxEntries }
        : {}),
      ...(this.meta?.restored ? { restored: true } : {}),
    });
    this.options.onMetaChange?.(this.meta);

    // Only one presenter at a time: a reloaded laptop replaces its old connection
    for (const other of this.options.connections()) {
      if (other !== connection && other.info?.role === "presenter") {
        this.end(other, CLOSE_CODES.replaced, "Another presenter connection replaced this one.");
      }
    }

    connection.info = { role: "presenter", participant: null, name: null };
    send(connection, this.hello(connection, "presenter", access.key));
    this.sendResponses(connection);
    this.schedulePresence();
  }

  private whyNotOpened({ credential }: JoinMessage): string {
    const advice = "give the presentation's `live` option a different `room`.";
    if (this.options.auth.open) {
      return `Someone else has opened a room with this name, so ${advice}`;
    }
    if (credential === undefined) {
      return "Opening this room needs the relay's secret, or an invite.";
    }
    const reason = "That relay secret or invite can't open this room.";
    return this.meta === null ? reason : `${reason} If it's someone else's, ${advice}`;
  }

  /**
   * Returns whose the room is and its key, for a presenter who may open it, or `null` for one who
   * may not. An invite opens new rooms, and ones that the same invite opened before.
   */
  private async openAs(message: JoinMessage): Promise<Pick<RoomMeta, "owner" | "key"> | null> {
    const { auth } = this.options;
    const { meta } = this;
    const identity = await auth.identify(this.name, message.credential);

    if (meta === null) {
      const owner: RoomOwner | null = identity ?? (auth.open ? { type: "open" } : null);
      return owner === null
        ? null
        : { owner, key: isRoomKey(message.key) ? message.key : randomToken() };
    }

    const { owner, key } = meta;
    if (await auth.isAllowed(owner)) {
      const isOwner =
        identity?.type === "secret" ||
        (identity?.type === "invite" && owner.type === "invite" && identity.id === owner.id) ||
        safeEqual(message.key, key);
      return isOwner ? { owner, key } : null;
    }
    // Whoever had the room can't open it any more, and knows its key, so it gets a new one
    return identity?.type === "secret" ? { owner: identity, key: randomToken() } : null;
  }

  private async joinAsRemote(connection: RelayConnection, message: JoinMessage): Promise<void> {
    if (
      this.meta === null ||
      !safeEqual(message.key, this.meta.key) ||
      !(await this.options.auth.isAllowed(this.meta.owner))
    ) {
      this.refuse(connection, "not-allowed", "This remote's link is out of date. Scan it again.");
      return;
    }

    connection.info = { role: "remote", participant: null, name: null };
    send(connection, this.hello(connection, "remote"));
    this.sendResponses(connection);
    this.sendAudience(connection, "remote");
    this.schedulePresence();
  }

  private joinAsViewer(connection: RelayConnection, message: JoinMessage): void {
    if (this.meta === null || this.now() - this.lastPresenter(this.meta) > JOIN_WINDOW) {
      this.refuse(connection, "room-not-found", "This presentation hasn't started, or has ended.");
      return;
    }
    if (this.count("viewer") >= this.options.limits.viewers) {
      this.refuse(connection, "room-full", "This presentation's audience is full.");
      return;
    }
    const participant = message.participant;
    if (typeof participant !== "string" || !PARTICIPANT_PATTERN.test(participant)) {
      this.refuse(connection, "bad-message", "Viewers need a participant id.");
      return;
    }

    connection.info = { role: "viewer", participant, name: cleanName(message.name) };
    send(connection, this.hello(connection, "viewer"));
    this.sendAudience(connection, "viewer");
    send(connection, { type: "mine", responses: this.log.responsesBy(participant) });
    for (const input of this.publicQuestions()) {
      send(connection, this.boards.forNewViewer(this.log, input));
      send(connection, this.ownQuestions(input, participant));
    }
    this.schedulePresence();
  }

  private async receiveFromControl(
    connection: RelayConnection,
    info: ConnectionInfo,
    message: ClientMessage,
    size: number,
  ): Promise<void> {
    switch (message.type) {
      case "publish": {
        const { channel, to, data, keep } = message;
        const about = { type: "publish" } as const;
        if (typeof channel !== "string" || !CHANNEL_PATTERN.test(channel)) {
          this.refuse(connection, "bad-message", "Channel names are short lowercase words.", about);
          return;
        }
        if (!AUDIENCES.includes(to)) {
          this.refuse(connection, "bad-message", "That isn't someone to publish to.", about);
          return;
        }
        if (keep === true) {
          if (!this.kept.has(channel) && this.kept.size >= MAX_KEPT_CHANNELS) {
            this.refuse(connection, "bad-message", "Too many channels are kept.", about);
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
        if (info.role === "presenter") {
          await this.setAudience(connection, message.audience);
        }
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
        const input = this.publicQuestions().find((open) => open.id === this.log.inputOf(entry));
        if (input !== undefined) {
          this.scheduleBoard(input.id);
          this.sendOwnQuestions(input, this.log.participantOf(entry));
        }
        return;
      }
      case "clear": {
        const { input } = message;
        if (input !== null && !isValidInputId(input)) {
          this.refuse(connection, "bad-message", "That isn't an input.", { type: "clear" });
          return;
        }
        await this.append({ kind: "clear", input });
        await this.compact();
        this.reactions.clear(input);
        await this.saveReactions();
        this.broadcast(
          { type: "reaction-totals", totals: this.reactions.totals() },
          (role) => role !== "viewer",
        );
        this.sendViewersTheirs();
        return;
      }
      case "restore": {
        if (info.role === "presenter") {
          await this.restore(connection, message, size);
        }
        return;
      }
      default:
        // Ignore messages this relay doesn't know, from newer clients
        return;
    }
  }

  /** Shows the audience something else, opening and closing inputs. */
  private async setAudience(connection: RelayConnection, value: unknown): Promise<void> {
    const about = { type: "audience" } as const;
    const result = sanitizeAudience(value);
    if (result === null) {
      this.refuse(connection, "bad-message", "That isn't a valid audience state.", about);
      return;
    }
    const { audience, problems } = result;
    const before = new Map(this.publicQuestions().map((input) => [input.id, input.moderated]));
    this.audience = audience;
    await this.options.storage.put({ audience });
    await this.noteSingleInputs(audience.inputs);
    this.broadcast({ type: "audience", audience }, (role) => role !== "presenter");

    for (const input of this.publicQuestions()) {
      if (before.get(input.id) !== input.moderated) {
        this.boards.forget(input.id);
        this.sendBoard(input);
        for (const [viewer, participant] of this.viewers()) {
          send(viewer, this.ownQuestions(input, participant));
        }
      }
      before.delete(input.id);
    }
    for (const closed of before.keys()) {
      this.boards.forget(closed);
    }
    if (problems.length > 0) {
      this.refuse(connection, "bad-message", problems.join(" "), about);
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
      await this.options.storage.put({ "single-inputs": Array.from(this.singleInputs) });
    }
  }

  /** Takes back a log that this relay lost, which can come in several parts. */
  private async restore(
    connection: RelayConnection,
    message: Extract<ClientMessage, { type: "restore" }>,
    size: number,
  ): Promise<void> {
    const parts = this.restores.get(connection) ?? { entries: [], reactions: null, size: 0 };
    this.restores.set(connection, parts);
    parts.size += size;
    if (parts.size > MAX_RESTORE_SIZE) {
      // Later parts are ignored too, so this is only said once
      if (parts.size - size <= MAX_RESTORE_SIZE) {
        parts.entries.length = 0;
        this.refuse(connection, "bad-message", "There are too many responses to restore.", {
          type: "restore",
        });
      }
      return;
    }
    if (Array.isArray(message.entries)) {
      for (const entry of message.entries as unknown[]) {
        parts.entries.push(entry);
      }
    }
    parts.reactions = message.reactions ?? parts.reactions;
    if (message.done !== true) {
      return;
    }
    this.restores.delete(connection);

    const { meta } = this;
    // A room can only have lost its log once, and giving it back again would repeat it
    if (meta !== null && meta.restored !== true) {
      const before = this.log.entries;
      this.log = restoreLog(parts.entries, this.log, this.options.limits.logEntries, (input) =>
        this.singleInputs.has(input),
      );
      this.reactions.addTotals(parts.reactions);
      const entries = new Map(this.log.entries.map((entry) => [logKey(entry.seq), entry]));
      await this.options.storage.put(Object.fromEntries(entries));
      await this.options.storage.delete(
        before.map((entry) => logKey(entry.seq)).filter((key) => !entries.has(key)),
      );
      await this.saveMeta({ ...meta, lastSeq: this.log.lastSeq, restored: true });
      await this.saveReactions();
      this.boards.forget();
      this.sendViewersTheirs();
    }
    for (const other of this.options.connections()) {
      if (other.info !== null && other.info.role !== "viewer") {
        this.sendResponses(other);
      }
    }
  }

  /** Deletes entries that no longer matter, returning whether there were any. */
  private async compact(): Promise<boolean> {
    const removed = this.log.compact((input) => this.singleInputs.has(input));
    if (removed.length === 0 || this.meta === null) {
      return false;
    }
    // Numbers aren't reused, even if the latest entries were removed
    await this.saveMeta({ ...this.meta, lastSeq: this.log.lastSeq });
    await this.options.storage.delete(removed.map((entry) => logKey(entry.seq)));
    return true;
  }

  /** Whether the log can take another entry, after making room if it's full and that can help. */
  private async hasRoom(): Promise<boolean> {
    if (this.log.entries.length < this.maxEntries) {
      return true;
    }
    // Looking reads the whole log, which would be slow to do for every message
    const now = this.now();
    if (now - this.lastCompact < COMPACT_INTERVAL) {
      return false;
    }
    this.lastCompact = now;
    await this.compact();
    return this.log.entries.length < this.maxEntries;
  }

  /** A viewer's name, for their responses. Presentations that don't ask for names don't keep them. */
  private nameOf(info: ConnectionInfo): string | null {
    return this.audience?.names === "off" ? null : info.name;
  }

  private async receiveFromViewer(
    connection: RelayConnection,
    info: ConnectionInfo,
    message: ClientMessage,
  ): Promise<void> {
    const participant = info.participant ?? "";
    const about = subjectOf(message);
    const refuse = (code: LiveErrorCode, text: string) =>
      this.refuse(connection, code, text, about);

    switch (message.type) {
      case "respond": {
        const input = this.openInput(message.input);
        if (input === null || input.kind === "reactions") {
          refuse("input-closed", "That question has closed.");
          return;
        }
        if (this.audience?.names === "required" && info.name === null) {
          refuse("name-required", "Add your name before answering.");
          return;
        }
        const value = normalizeResponse(input, message.value);
        if (value === null) {
          refuse("invalid-response", "That answer isn't one this input takes.");
          return;
        }
        if (input.kind === "questions") {
          const { items } = this.log.ownQuestions(input.id, participant, input.moderated);
          if (items.filter((item) => !item.answered).length >= MAX_WAITING_QUESTIONS) {
            refuse(
              "too-many-messages",
              `You have ${MAX_WAITING_QUESTIONS} questions waiting already. You can ask more once some are answered.`,
            );
            return;
          }
        }
        if (!(await this.hasRoom())) {
          refuse("log-full", "This presentation can't take more answers.");
          return;
        }
        await this.append({
          kind: "response",
          input: input.id,
          participant,
          name: this.nameOf(info),
          value,
        });
        send(connection, { type: "received", input: input.id });
        if (isPublicQuestions(input)) {
          this.sendOwnQuestions(input, participant);
          this.scheduleBoard(input.id);
        }
        return;
      }
      case "vote": {
        const { entry } = message;
        const up = message.up === true;
        const inputId = typeof entry === "number" ? this.log.inputOf(entry) : null;
        const input = inputId === null ? null : this.openInput(inputId);
        if (input === null || !isPublicQuestions(input)) {
          refuse("input-closed", "That question isn't open for votes.");
          return;
        }
        if (this.log.hasVoted(entry, participant) !== up) {
          if (!(await this.hasRoom())) {
            refuse("log-full", "This presentation can't take more votes.");
            return;
          }
          await this.append({ kind: "vote", participant, entry, up });
          this.scheduleBoard(input.id);
        }
        this.sendOwnQuestions(input, participant);
        return;
      }
      case "react": {
        const input = this.openInput(message.input);
        if (input === null || input.kind !== "reactions") {
          refuse("input-closed", "Reactions have closed.");
          return;
        }
        if (!isValidReaction(input, message.emoji)) {
          refuse("invalid-response", "That reaction isn't one this presentation takes.");
          return;
        }
        const reaction = {
          input: input.id,
          emoji: message.emoji,
          participant,
          name: this.nameOf(info),
          time: this.now(),
        };
        this.reactions.add(input.id, message.emoji);
        this.scheduleReactionsSave();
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

  /** Adds an entry to the log and sends it to the presenter and remotes. */
  private async append(entry: DistributiveOmit<LogEntry, "seq" | "time">): Promise<void> {
    const full = { ...entry, seq: this.log.lastSeq + 1, time: this.now() } as LogEntry;
    this.log.add(full);
    await this.options.storage.put({ [logKey(full.seq)]: full });
    this.broadcast({ type: "log", entries: [full], reset: false }, (role) => role !== "viewer");
  }

  private scheduleReactionsSave(): void {
    this.reactionsTimer ??= setTimeout(() => {
      this.enqueue(() => this.saveReactions()).catch(() => {});
    }, REACTIONS_SAVE_DELAY);
  }

  private saveReactions(): Promise<void> {
    if (this.reactionsTimer !== null) {
      clearTimeout(this.reactionsTimer);
      this.reactionsTimer = null;
    }
    // The room may have been deleted since
    return this.meta === null
      ? Promise.resolve()
      : this.options.storage.put({ reactions: this.reactions.totals() });
  }

  /** Tells the presenter where phones can reach the relay, after that changes. */
  sendAddress(): void {
    for (const connection of this.options.connections()) {
      if (connection.info?.role === "presenter") {
        send(connection, { type: "address", publicUrl: this.getPublicUrl(connection) });
      }
    }
  }

  private getPublicUrl(connection: RelayConnection): string | null {
    return this.options.publicUrl?.(connection) ?? null;
  }

  private hello(connection: RelayConnection, role: LiveRole, key?: string): HelloMessage {
    return {
      type: "hello",
      protocol: LIVE_PROTOCOL_VERSION,
      role,
      room: this.name,
      epoch: this.meta?.epoch ?? "",
      ...(key === undefined ? {} : { key }),
      publicUrl: this.getPublicUrl(connection),
      limits: { ...this.options.limits, logEntries: this.maxEntries },
    };
  }

  /** Sends the presenter or a remote every response and how many reactions there were. */
  private sendResponses(connection: RelayConnection): void {
    send(connection, { type: "log", entries: this.log.entries, reset: true });
    send(connection, { type: "reaction-totals", totals: this.reactions.totals() });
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

  /** Sends viewers their own answers and questions, and lists of questions, after a big change. */
  private sendViewersTheirs(): void {
    const questions = this.publicQuestions();
    for (const input of questions) {
      this.sendBoard(input);
    }
    for (const [viewer, participant] of this.viewers()) {
      send(viewer, { type: "mine", responses: this.log.responsesBy(participant) });
      for (const input of questions) {
        send(viewer, this.ownQuestions(input, participant));
      }
    }
  }

  private openInput(id: unknown): InputSpec | null {
    return this.audience?.inputs.find((input) => input.id === id) ?? null;
  }

  /** Open inputs whose questions viewers see. */
  private publicQuestions(): PublicQuestions[] {
    return (this.audience?.inputs ?? []).filter(isPublicQuestions);
  }

  /** Joined viewers, with their participant ids. */
  private *viewers(): Iterable<[RelayConnection, string]> {
    for (const connection of this.options.connections()) {
      const { info } = connection;
      if (info?.role === "viewer" && info.participant !== null) {
        yield [connection, info.participant];
      }
    }
  }

  /** Whether the presenter is connected. */
  hasPresenter(): boolean {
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
    this.presenceTimer ??= setTimeout(() => {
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

  /** Sends viewers what changed in a public list of questions, at most a few times a second. */
  private scheduleBoard(inputId: string): void {
    if (this.boardTimers.has(inputId)) {
      return;
    }
    this.boardTimers.set(
      inputId,
      setTimeout(() => {
        const input = this.publicQuestions().find((open) => open.id === inputId);
        if (input === undefined) {
          this.boardTimers.delete(inputId);
        } else {
          this.sendBoard(input);
        }
      }, BROADCAST_DELAY),
    );
  }

  private sendBoard(input: PublicQuestions): void {
    clearTimeout(this.boardTimers.get(input.id));
    this.boardTimers.delete(input.id);
    const message = this.boards.update(this.log, input);
    if (message !== null) {
      this.broadcast(message, (role) => role === "viewer");
    }
  }

  /** Sends a viewer the questions they asked and upvoted, on each device they have open. */
  private sendOwnQuestions(input: PublicQuestions, participant: string | null): void {
    for (const [viewer, id] of this.viewers()) {
      if (id === participant) {
        send(viewer, this.ownQuestions(input, id));
      }
    }
  }

  private ownQuestions(input: PublicQuestions, participant: string): ServerMessage {
    return {
      type: "own-questions",
      input: input.id,
      ...this.log.ownQuestions(input.id, participant, input.moderated),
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

  /** Refuses a message, or the whole connection for errors that end it. */
  private refuse(
    connection: RelayConnection,
    code: LiveErrorCode,
    message: string,
    about?: ErrorSubject | null,
  ): void {
    const isJoining = connection.info === null;
    if (FATAL_ERRORS.has(code) || isJoining) {
      this.ended.add(connection);
      refuseConnection(connection, code, message);
      return;
    }
    send(connection, { type: "error", code, message, ...(about ? { about } : {}) });
    if (connection.info?.role === "viewer") {
      const refusals = (this.refusals.get(connection) ?? 0) + 1;
      this.refusals.set(connection, refusals);
      if (refusals > MAX_REFUSED_MESSAGES) {
        this.end(connection, CLOSE_CODES.refused, "Too many refused messages.");
        this.schedulePresence();
      }
    }
  }

  private end(connection: RelayConnection, code: number, reason: string): void {
    this.ended.add(connection);
    connection.info = null;
    connection.close(code, reason);
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Closes a connection that can't join, or can't stay, after saying why. */
export function refuseConnection(
  connection: RelayConnection,
  code: LiveErrorCode,
  message: string,
): void {
  connection.info = null;
  send(connection, { type: "error", code, message });
  // Reasons can be at most 123 bytes long
  connection.close(CLOSE_CODES.refused, message.slice(0, 120));
}

function send(connection: RelayConnection, message: ServerMessage): void {
  connection.send(JSON.stringify(message));
}

function parseMessage(text: string): ClientMessage | null {
  try {
    const message = JSON.parse(text) as Partial<ClientMessage> | null;
    return typeof message?.type === "string" ? (message as ClientMessage) : null;
  } catch {
    return null;
  }
}

/** Returns what an error about a viewer's message is about. */
function subjectOf(message: string | ClientMessage): ErrorSubject | null {
  const parsed = typeof message === "string" ? parseMessage(message) : message;
  switch (parsed?.type) {
    case "respond":
    case "react":
      return typeof parsed.input === "string" ? { type: parsed.type, input: parsed.input } : null;
    case "vote":
      return typeof parsed.entry === "number" ? { type: "vote", entry: parsed.entry } : null;
    default:
      return null;
  }
}

function isPublicQuestions(input: InputSpec): input is PublicQuestions {
  return input.kind === "questions" && input.public;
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

const encoder = new TextEncoder();

/** Returns a string's length in UTF-8 bytes, or a lower bound when that's within `limit`. */
function byteLength(text: string, limit: number): number {
  // Every character takes at most 3 bytes, so short strings needn't be measured
  return text.length * 3 <= limit ? text.length : encoder.encode(text).length;
}
