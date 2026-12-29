import { InputSpec } from "./inputs";
import { BoardItem, LogEntry, OwnQuestion } from "./log";

/**
 * The live protocol: JSON messages over one WebSocket per device. Every relay speaks it, whether
 * it runs on the presenter's laptop, in a container, or on Cloudflare, so presentations only
 * need a URL.
 *
 * Relays and clients ignore message types and fields they don't know, so newer clients can add
 * features through channels (see `PublishMessage`) without a newer relay.
 */
export const LIVE_PROTOCOL_VERSION = 1;

/**
 * The oldest version that relays and clients still understand. Each side tells the other its
 * version and refuses only ones older than this, so that a relay keeps working with newer
 * presentations.
 */
export const OLDEST_PROTOCOL_VERSION = 1;

/** Whether this version of the protocol can talk to another one. */
export function isSupportedProtocol(version: unknown): boolean {
  return Number.isInteger(version) && (version as number) >= OLDEST_PROTOCOL_VERSION;
}

/** Who's connecting: the presenter's laptop, a phone remote, or an audience member. */
export type LiveRole = "presenter" | "remote" | "viewer";

/**
 * How a presenter proves it may open a room: with the relay's secret, which opens any room, or an
 * invite signed with it, which opens new rooms and ones the same invite opened before.
 */
export type LiveCredential = { readonly secret: string } | { readonly invite: string };

/** Who a published message goes to. "controls" is the presenter and every remote. */
export type LiveAudience = "all" | "viewers" | "remotes" | "presenter" | "controls";

/** Whether the audience is asked for their names. */
export const LiveNames = {
  OFF: "off",
  OPTIONAL: "optional",
  REQUIRED: "required",
} as const;

export type LiveNames = (typeof LiveNames)[keyof typeof LiveNames];

/** What the audience page shows, sent by the presenter whenever it changes. */
export interface AudienceState {
  readonly title: string | null;
  readonly names: LiveNames;
  /** Inputs that are open now, in the order they're shown. */
  readonly inputs: readonly InputSpec[];
}

/** The most a relay accepts, which it tells every client when they join. */
export interface RelayLimits {
  /** Longest message from the presenter or a remote, in bytes. */
  readonly controlMessageBytes: number;
  /** Longest message from a viewer, in bytes. */
  readonly viewerMessageBytes: number;
  /** Messages each viewer may send per second, on average. */
  readonly viewerMessagesPerSecond: number;
  /**
   * Most entries a room's log can hold: responses, votes and reviews. A relay's limit is the most
   * any room can ask for; a room's is what its presenter asked for, up to that.
   */
  readonly logEntries: number;
  readonly viewers: number;
}

// Messages from clients to the relay

export interface JoinMessage {
  readonly type: "join";
  readonly protocol: number;
  readonly role: LiveRole;
  /** For the presenter. */
  readonly credential?: LiveCredential;
  /** For the presenter: most entries the room's log should hold, up to the relay's limit. */
  readonly maxEntries?: number;
  /**
   * The room's key. A remote needs it. A presenter gives the one it was given before, which opens
   * the room again without a credential, or keeps remotes' links working if the relay lost the room.
   */
  readonly key?: string;
  /** For a viewer: a random id their browser keeps, so their answers survive reloads. */
  readonly participant?: string;
  /** For a viewer, if the presentation asks for names. */
  readonly name?: string;
}

/**
 * Sends any data to others in the room, for the presenter and remotes. The relay passes it on
 * without looking inside, and with `keep`, also sends the latest one on each channel to whoever
 * joins later. Slide state, notes, previews, remote commands and the pointer all use channels, and
 * so can future features.
 */
export interface PublishMessage {
  readonly type: "publish";
  readonly channel: string;
  readonly to: LiveAudience;
  readonly data: unknown;
  readonly keep?: boolean;
}

/** The presenter approving, hiding, featuring or marking as answered a response. */
export interface ReviewChange {
  readonly approved?: boolean;
  readonly answered?: boolean;
  readonly featured?: boolean;
}

export type ClientMessage =
  | JoinMessage
  | { readonly type: "ping" }
  | PublishMessage
  /** From the presenter: what the audience page should show. */
  | { readonly type: "audience"; readonly audience: AudienceState }
  /** From the presenter or a remote. */
  | ({ readonly type: "review"; readonly entry: number } & ReviewChange)
  /** From the presenter or a remote: clears one input's responses, or all of them. */
  | { readonly type: "clear"; readonly input: string | null }
  /**
   * From the presenter, after the relay lost the room's log, like when it restarted. A long log is
   * sent in parts, and the relay answers the last one, with `done`, with the log it has now.
   */
  | {
      readonly type: "restore";
      readonly entries: readonly LogEntry[];
      readonly reactions?: ReactionTotals;
      readonly done: boolean;
    }
  /** From a viewer. */
  | { readonly type: "respond"; readonly input: string; readonly value: unknown }
  | { readonly type: "vote"; readonly entry: number; readonly up: boolean }
  | { readonly type: "react"; readonly input: string; readonly emoji: string }
  | { readonly type: "rename"; readonly name: string };

// Messages from the relay to clients

export interface HelloMessage {
  readonly type: "hello";
  readonly protocol: number;
  readonly role: LiveRole;
  readonly room: string;
  /** Changes when the relay starts the room over, like after losing its storage. */
  readonly epoch: string;
  /** For the presenter: the room's key, which remotes need. */
  readonly key?: string;
  /** Where phones can reach this relay, if it knows, like `https://live.example.com`. */
  readonly publicUrl: string | null;
  readonly limits: RelayLimits;
}

/** How many devices are in the room. */
export interface Presence {
  readonly presenter: boolean;
  readonly remotes: number;
  readonly viewers: number;
  /** Whether an answer was refused because the room's log is full, and it still is. */
  readonly isFull?: boolean;
}

/** A reaction, as the presenter and remotes receive it. */
export interface ReactionEvent {
  readonly input: string;
  readonly emoji: string;
  readonly participant: string;
  readonly name: string | null;
  readonly time: number;
}

/** How many of each reaction arrived, by input and then by emoji. */
export type ReactionTotals = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** The message that an error is about, if it's about one. */
export type ErrorSubject =
  | { readonly type: "respond" | "react"; readonly input: string }
  | { readonly type: "vote"; readonly entry: number }
  | { readonly type: "review" | "clear" | "audience" | "publish" | "restore" };

export type ServerMessage =
  | HelloMessage
  | { readonly type: "pong" }
  /** For the presenter: where phones can reach this relay now, after that changed since `hello`. */
  | { readonly type: "address"; readonly publicUrl: string | null }
  | {
      readonly type: "error";
      readonly code: LiveErrorCode;
      readonly message: string;
      readonly about?: ErrorSubject;
    }
  /** Something published on a channel. */
  | { readonly type: "message"; readonly channel: string; readonly data: unknown }
  | { readonly type: "audience"; readonly audience: AudienceState }
  /** For the presenter and remotes: log entries, after all of them with `reset`. */
  | { readonly type: "log"; readonly entries: readonly LogEntry[]; readonly reset: boolean }
  | { readonly type: "presence"; readonly presence: Presence }
  | { readonly type: "reaction"; readonly reaction: ReactionEvent }
  /** For the presenter and remotes, when they join and after a clear: every reaction so far. */
  | { readonly type: "reaction-totals"; readonly totals: ReactionTotals }
  /** For a viewer: their own answers so far, by input. */
  | { readonly type: "mine"; readonly responses: Readonly<Record<string, unknown[]>> }
  /**
   * For viewers: a public list of questions, the same for everyone. With `reset`, `items` is the
   * whole list; otherwise it's the ones that are new or changed, and `removed` are ones to drop.
   */
  | {
      readonly type: "board";
      readonly input: string;
      readonly items: readonly BoardItem[];
      readonly removed: readonly number[];
      /** How many questions there are, which can be more than the list holds. */
      readonly total: number;
      readonly reset: boolean;
    }
  /** For a viewer: the questions they asked, and the ones they upvoted, on a public list. */
  | {
      readonly type: "own-questions";
      readonly input: string;
      readonly items: readonly OwnQuestion[];
      readonly voted: readonly number[];
    }
  /** For viewers: what everyone just reacted with, on inputs whose reactions are public. */
  | { readonly type: "reactions"; readonly counts: ReactionTotals }
  /** For a viewer: an answer was accepted. */
  | { readonly type: "received"; readonly input: string };

export type LiveErrorCode =
  | "bad-message"
  | "unsupported-protocol"
  | "not-allowed"
  | "room-not-found"
  /** For the presenter, whose room was deleted along with its responses. */
  | "room-deleted"
  | "room-full"
  | "relay-full"
  | "too-many-messages"
  | "input-closed"
  | "invalid-response"
  | "log-full"
  | "name-required";

/**
 * Errors that end a connection, rather than refusing one message. A `bad-message` ends it only
 * when joining.
 */
export const FATAL_ERRORS: ReadonlySet<LiveErrorCode> = new Set([
  "unsupported-protocol",
  "not-allowed",
  "room-not-found",
  "room-deleted",
  "room-full",
  "relay-full",
]);

/** Fatal errors that can pass by themselves, so clients keep trying, slowly. */
export const TEMPORARY_ERRORS: ReadonlySet<LiveErrorCode> = new Set([
  "room-not-found",
  "room-full",
  "relay-full",
]);

/** Close codes for WebSockets that a relay ends, from the range for applications. */
export const CLOSE_CODES = {
  /** The client shouldn't reconnect, like after a wrong key. */
  refused: 4000,
  /** Another presenter connection replaced this one. */
  replaced: 4001,
} as const;

const ROOM_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Whether a string can be a room's name: lowercase letters, digits and dashes. */
export function isValidRoomName(room: string): boolean {
  return ROOM_PATTERN.test(room);
}

/**
 * Makes a room name from a title, like "spring-talk" from "Spring Talk!". Titles that are mostly in
 * other alphabets end with a code that's different for each one, so they don't share a room.
 */
export function toRoomName(title: string): string {
  const letters = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const name = letters
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  const base = name.length > 0 ? name : "presentation";
  const used = letters.match(/[a-z0-9]/g)?.length ?? 0;
  const left = letters.match(/(?![a-z0-9])[\p{L}\p{N}]/gu)?.length ?? 0;
  return left > used ? `${base}-${getShortHash(title.normalize("NFKC"))}` : base;
}

/** Returns a few letters and digits that are the same whenever the text is (FNV-1a). */
function getShortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Paths that every relay serves, under its base URL. */
export const RELAY_PATHS = {
  socket: (room: string) => `/socket/${room}`,
  audience: (room: string) => `/r/${room}`,
  remote: (room: string) => `/remote/${room}`,
} as const;
