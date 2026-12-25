import { InputSpec, isValidInputId, isValidReaction, normalizeResponse } from "../protocol/inputs";
import { LogEntry } from "../protocol/log";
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
import { randomToken, RelayAuth } from "./RelayAuth";
import { RoomAccess } from "./RoomAccess";
import { RoomData, RoomMeta, STORAGE_VERSION } from "./RoomData";
import { sanitizeAudience } from "./sanitizeAudience";
import { RoomStorage } from "./storage";
import { ViewerLimits } from "./ViewerLimits";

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

/** What a presenter has sent so far of a log that the relay lost. */
interface Restore {
  readonly entries: unknown[];
  reactions: unknown;
  size: number;
}

/** How long viewers can join after the presenter was last connected. */
const JOIN_WINDOW = 24 * 60 * 60 * 1000;
const CHANNEL_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const PARTICIPANT_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_NAME_LENGTH = 40;
const BROADCAST_DELAY = 250;
/** How many questions a viewer can have waiting for an answer, on one input. */
const MAX_WAITING_QUESTIONS = 20;
/** How many answers a viewer can give to one input that takes several, so nobody fills the log. */
const MAX_ANSWERS = 100;
/** The longest log a presenter can give back, in characters of JSON. */
const MAX_RESTORE_SIZE = 32 * 1024 * 1024;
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
  private readonly data: RoomData;
  private readonly access: RoomAccess;
  private readonly viewerLimits: ViewerLimits;
  private readonly boards = new QuestionBoards();
  /** Public reactions that viewers haven't been told about yet. */
  private readonly newReactions = new ReactionCounts();
  private queue: Promise<void> = Promise.resolve();

  /** Connections that the room closed, whose last messages may still arrive. */
  private readonly ended = new WeakSet<RelayConnection>();
  private readonly restores = new WeakMap<RelayConnection, Restore>();
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private reactionsTimer: ReturnType<typeof setTimeout> | null = null;
  private publicReactionsTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly boardTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: LiveRoomOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    const { auth, limits, name, storage } = options;
    this.data = new RoomData(name, storage, limits.logEntries, this.now);
    this.access = new RoomAccess(name, auth);
    this.viewerLimits = new ViewerLimits(limits.viewerMessagesPerSecond, this.now);
  }

  get name(): string {
    return this.options.name;
  }

  /** Handles a message from a connection. Messages are handled one at a time, in order. */
  handleMessage(connection: RelayConnection, text: string): Promise<void> {
    return this.enqueue(() => this.receive(connection, text), false).catch(() => {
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
      if (role === "presenter" && this.data.meta !== null) {
        await this.data.saveMeta({ ...this.data.meta, lastPresenter: left });
        this.options.onMetaChange?.(this.data.meta);
      }
    }, false).catch(() => {});
  }

  /** Stores anything that isn't yet, after handling everything so far. */
  flush(): Promise<void> {
    return this.enqueue(async () => {
      if (this.reactionsTimer !== null) {
        await this.saveReactions();
      }
    }, false);
  }

  /** When the room's data will be deleted, or `null` if never or while the presenter is here. */
  private expiresAt(): number | null {
    const { expireAfter = null } = this.options;
    if (this.data.meta === null || expireAfter === null || this.hasPresenter()) {
      return null;
    }
    return this.data.meta.lastPresenter + expireAfter;
  }

  private isExpired(): boolean {
    const expires = this.expiresAt();
    return expires !== null && this.now() >= expires;
  }

  /** When the presenter was last connected, or now if they still are. */
  private lastPresenter(meta: RoomMeta): number {
    return this.hasPresenter() ? this.now() : meta.lastPresenter;
  }

  /** Returns what the room holds, or `null` if it was never opened. */
  summary(): Promise<RoomSummary | null> {
    return this.enqueue(async () => {
      if (this.data.meta === null) {
        return null;
      }
      return {
        name: this.name,
        created: this.data.meta.created,
        lastPresenter: this.lastPresenter(this.data.meta),
        expires: this.expiresAt(),
        ...this.data.measure(),
        entries: this.data.log.entries.length,
        maxEntries: this.data.maxEntries,
        presence: this.getPresence(),
      };
    });
  }

  /** Returns the room's responses and what the audience was shown, or `null` if never opened. */
  export(): Promise<RoomExport | null> {
    return this.enqueue(async () =>
      this.data.meta === null
        ? null
        : {
            room: this.name,
            exported: this.now(),
            created: this.data.meta.created,
            lastPresenter: this.lastPresenter(this.data.meta),
            audience: this.data.audience,
            entries: this.data.log.entries,
            reactions: this.data.reactions.totals(),
          },
    );
  }

  /** Deletes the room's data and disconnects everyone in it, returning whether it had any. */
  destroy(): Promise<boolean> {
    return this.enqueue(() => this.deleteNow(), false);
  }

  /** Deletes the room's data if it has expired, returning whether it did. */
  expireIfDue(): Promise<boolean> {
    return this.enqueue(async () => this.isExpired() && (await this.deleteNow()), false);
  }

  /** Disconnects the presenter and remotes if whose room it is may no longer open it. */
  checkOwner(): Promise<void> {
    return this.enqueue(async () => {
      if (this.data.meta === null || (await this.options.auth.isAllowed(this.data.meta.owner))) {
        return;
      }
      for (const connection of this.options.connections()) {
        if (connection.info !== null && connection.info.role !== "viewer") {
          this.refuse(connection, "not-allowed", "The invite that opened this room was revoked.");
        }
      }
      this.schedulePresence();
    }, false);
  }

  private async deleteNow(): Promise<boolean> {
    const hadData = this.data.meta !== null;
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
    await this.data.wipe();
    this.boards.forget();
  }

  /**
   * Runs work after the room has loaded, in turn with its messages. Work that doesn't use the log,
   * or that loads it only once it knows it needs it, can say so, to leave the log unread.
   */
  private enqueue<T>(work: () => Promise<T>, usesLog = true): Promise<T> {
    const result = this.queue
      .then(() => (usesLog ? this.data.loadLog() : this.data.load()))
      .then(work);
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

    if (info?.role === "viewer" && !this.viewerLimits.allowMessage(connection)) {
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
      // Reactions and names aren't in the log
      if (message.type !== "react" && message.type !== "rename") {
        await this.data.loadLog();
      }
      await this.receiveFromViewer(connection, info, message);
    } else {
      await this.data.loadLog();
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
        await this.joinAsViewer(connection, message);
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
    const access = await this.access.open(this.data.meta, message);
    if (access === null) {
      this.refuse(connection, "not-allowed", this.access.whyNotOpened(this.data.meta, message));
      return;
    }
    if (this.options.isRelayFull?.()) {
      this.refuse(connection, "relay-full", "Too many presentations are live on this relay.");
      return;
    }

    await this.data.loadLog();
    const { maxEntries } = message;
    await this.data.saveMeta({
      version: STORAGE_VERSION,
      epoch: this.data.meta?.epoch ?? randomToken(8),
      created: this.data.meta?.created ?? this.now(),
      ...access,
      lastPresenter: this.now(),
      lastSeq: this.data.log.lastSeq,
      ...(typeof maxEntries === "number" && Number.isInteger(maxEntries) && maxEntries > 0
        ? { maxEntries }
        : {}),
      ...(this.data.meta?.restored ? { restored: true } : {}),
    });
    this.options.onMetaChange?.(this.data.meta);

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

  private async joinAsRemote(connection: RelayConnection, message: JoinMessage): Promise<void> {
    const { meta } = this.data;
    if (meta === null || !(await this.access.canControl(meta, message.key))) {
      this.refuse(connection, "not-allowed", "This remote's link is out of date. Scan it again.");
      return;
    }

    await this.data.loadLog();
    connection.info = { role: "remote", participant: null, name: null };
    send(connection, this.hello(connection, "remote"));
    this.sendResponses(connection);
    this.sendAudience(connection, "remote");
    this.schedulePresence();
  }

  private async joinAsViewer(connection: RelayConnection, message: JoinMessage): Promise<void> {
    if (this.data.meta === null || this.now() - this.lastPresenter(this.data.meta) > JOIN_WINDOW) {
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

    await this.data.loadLog();
    connection.info = { role: "viewer", participant, name: cleanName(message.name) };
    send(connection, this.hello(connection, "viewer"));
    this.sendAudience(connection, "viewer");
    send(connection, { type: "mine", responses: this.data.log.responsesBy(participant) });
    for (const input of this.publicQuestions()) {
      send(connection, this.boards.forNewViewer(this.data.log, input));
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
        if (keep === true && !(await this.data.keep(channel, { to, data }))) {
          this.refuse(connection, "bad-message", "Too many channels are kept.", about);
          return;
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
        if (typeof entry !== "number" || !this.data.log.hasResponse(entry)) {
          return;
        }
        await this.append({
          kind: "review",
          entry,
          ...(typeof approved === "boolean" ? { approved } : {}),
          ...(typeof answered === "boolean" ? { answered } : {}),
          ...(typeof featured === "boolean" ? { featured } : {}),
        });
        const input = this.publicQuestions().find(
          (open) => open.id === this.data.log.inputOf(entry),
        );
        if (input !== undefined) {
          this.scheduleBoard(input.id);
          this.sendOwnQuestions(input, this.data.log.participantOf(entry));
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
        await this.data.compact();
        this.schedulePresence();
        this.data.reactions.clear(input);
        await this.saveReactions();
        this.broadcast(
          { type: "reaction-totals", totals: this.data.reactions.totals() },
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
    await this.data.saveAudience(audience);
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

    if (await this.data.restore(parts.entries, parts.reactions)) {
      this.boards.forget();
      this.sendViewersTheirs();
    }
    for (const other of this.options.connections()) {
      if (other.info !== null && other.info.role !== "viewer") {
        this.sendResponses(other);
      }
    }
  }

  /** A viewer's name, for their responses. Presentations that don't ask for names don't keep them. */
  private nameOf(info: ConnectionInfo): string | null {
    return this.data.audience?.names === "off" ? null : info.name;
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
        if (this.data.audience?.names === "required" && info.name === null) {
          refuse("name-required", "Add your name before answering.");
          return;
        }
        const value = normalizeResponse(input, message.value);
        if (value === null) {
          refuse("invalid-response", "That answer isn't one this input takes.");
          return;
        }
        if (input.kind === "questions") {
          const { items } = this.data.log.ownQuestions(input.id, participant, input.moderated);
          if (items.filter((item) => !item.answered).length >= MAX_WAITING_QUESTIONS) {
            refuse(
              "too-many-messages",
              `You have ${MAX_WAITING_QUESTIONS} questions waiting already. You can ask more once some are answered.`,
            );
            return;
          }
        }
        const answers = this.data.log.responsesBy(participant)[input.id] ?? [];
        if (input.allowMultiple && answers.length >= MAX_ANSWERS) {
          refuse("too-many-messages", "You've given as many answers as this question takes.");
          return;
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
        const inputId = typeof entry === "number" ? this.data.log.inputOf(entry) : null;
        const input = inputId === null ? null : this.openInput(inputId);
        if (input === null || !isPublicQuestions(input)) {
          refuse("input-closed", "That question isn't open for votes.");
          return;
        }
        if (this.data.log.hasVoted(entry, participant) !== up) {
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
        this.data.reactions.add(input.id, message.emoji);
        this.scheduleReactionsSave();
        this.broadcast({ type: "reaction", reaction }, (role) => role !== "viewer");
        if (input.public) {
          this.newReactions.add(input.id, message.emoji);
          this.schedulePublicReactions();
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

  /** Whether there's room for another entry, telling the presenter if that has changed. */
  private async hasRoom(): Promise<boolean> {
    const { isFull } = this.data;
    const hasRoom = await this.data.hasRoom();
    if (hasRoom === isFull) {
      this.schedulePresence();
    }
    return hasRoom;
  }

  /** Adds an entry to the log and sends it to the presenter and remotes. */
  private async append(entry: Parameters<RoomData["append"]>[0]): Promise<void> {
    const entries = [await this.data.append(entry)];
    this.broadcast({ type: "log", entries, reset: false }, (role) => role !== "viewer");
  }

  private scheduleReactionsSave(): void {
    this.reactionsTimer ??= setTimeout(() => {
      this.enqueue(() => this.saveReactions(), false).catch(() => {});
    }, REACTIONS_SAVE_DELAY);
  }

  private saveReactions(): Promise<void> {
    if (this.reactionsTimer !== null) {
      clearTimeout(this.reactionsTimer);
      this.reactionsTimer = null;
    }
    return this.data.saveReactions();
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
      epoch: this.data.meta?.epoch ?? "",
      ...(key === undefined ? {} : { key }),
      publicUrl: this.getPublicUrl(connection),
      limits: { ...this.options.limits, logEntries: this.data.maxEntries },
    };
  }

  /** Sends the presenter or a remote every response and how many reactions there were. */
  private sendResponses(connection: RelayConnection): void {
    send(connection, { type: "log", entries: this.data.log.entries, reset: true });
    send(connection, { type: "reaction-totals", totals: this.data.reactions.totals() });
  }

  /** Sends a newcomer what the audience sees, and the latest message on their kept channels. */
  private sendAudience(connection: RelayConnection, role: LiveRole): void {
    if (this.data.audience !== null) {
      send(connection, { type: "audience", audience: this.data.audience });
    }
    for (const [channel, { to, data }] of this.data.kept) {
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
      send(viewer, { type: "mine", responses: this.data.log.responsesBy(participant) });
      for (const input of questions) {
        send(viewer, this.ownQuestions(input, participant));
      }
    }
  }

  private openInput(id: unknown): InputSpec | null {
    return this.data.audience?.inputs.find((input) => input.id === id) ?? null;
  }

  /** Open inputs whose questions viewers see. */
  private publicQuestions(): PublicQuestions[] {
    return (this.data.audience?.inputs ?? []).filter(isPublicQuestions);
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

  /** Tells viewers what everyone just reacted with, at most a few times a second. */
  private schedulePublicReactions(): void {
    this.publicReactionsTimer ??= setTimeout(() => {
      this.publicReactionsTimer = null;
      const counts = this.newReactions.totals();
      this.newReactions.clear(null);
      this.broadcast({ type: "reactions", counts }, (role) => role === "viewer");
    }, BROADCAST_DELAY);
  }

  private getPresence(): Presence {
    return {
      presenter: this.hasPresenter(),
      remotes: this.count("remote"),
      viewers: this.count("viewer"),
      ...(this.data.isFull && { isFull: true }),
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
    const message = this.boards.update(this.data.log, input);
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
      ...this.data.log.ownQuestions(input.id, participant, input.moderated),
    };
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
    if (connection.info?.role === "viewer" && !this.viewerLimits.allowRefusal(connection)) {
      this.end(connection, CLOSE_CODES.refused, "Too many refused messages.");
      this.schedulePresence();
    }
  }

  private end(connection: RelayConnection, code: number, reason: string): void {
    this.ended.add(connection);
    connection.info = null;
    connection.close(code, reason);
  }
}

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

const encoder = new TextEncoder();

/** Returns a string's length in UTF-8 bytes, or a lower bound when that's within `limit`. */
function byteLength(text: string, limit: number): number {
  // Every character takes at most 3 bytes, so short strings needn't be measured
  return text.length * 3 <= limit ? text.length : encoder.encode(text).length;
}
