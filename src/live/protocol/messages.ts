import { InputSpec } from "./inputs";
import { BoardItem, LogEntry } from "./log";

/**
 * The live protocol: JSON messages over one WebSocket per device. Every relay speaks it, whether
 * it runs on the presenter's laptop, in a container, or on Cloudflare, so decks only need a URL.
 *
 * Relays and clients ignore message types and fields they don't know, so newer clients can add
 * features through channels (see `PublishMessage`) without a newer relay.
 */
export const LIVE_PROTOCOL_VERSION = 1;

/** Who's connecting: the deck on the presenter's laptop, a phone remote, or an audience member. */
export type LiveRole = "presenter" | "remote" | "viewer";

/** How a presenter proves it may open a room. */
export type LiveCredential =
  /** The relay's own secret. */
  | { readonly secret: string }
  /** An invite signed with the relay's secret. */
  | { readonly invite: string }
  /** The room's key, which the relay gave when the room was opened before. */
  | { readonly key: string };

/** Who a published message goes to. "controls" is the presenter and every remote. */
export type LiveAudience = "all" | "viewers" | "remotes" | "presenter" | "controls";

/** Whether the audience is asked for their names. */
export type LiveNames = "off" | "optional" | "required";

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
  /** For a remote: the room's key. */
  readonly key?: string;
  /** For a viewer: a random id their browser keeps, so their answers survive reloads. */
  readonly participant?: string;
  /** For a viewer, if the talk asks for names. */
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
  /** From the presenter, after the relay lost the room's log, like when it restarted. */
  | { readonly type: "restore"; readonly entries: readonly LogEntry[] }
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
}

/** A reaction, as the presenter and remotes receive it. */
export interface ReactionEvent {
  readonly input: string;
  readonly emoji: string;
  readonly participant: string;
  readonly name: string | null;
  readonly time: number;
}

export type ServerMessage =
  | HelloMessage
  | { readonly type: "pong" }
  | { readonly type: "error"; readonly code: LiveErrorCode; readonly message: string }
  /** Something published on a channel. */
  | { readonly type: "message"; readonly channel: string; readonly data: unknown }
  | { readonly type: "audience"; readonly audience: AudienceState }
  /** For the presenter and remotes: log entries, after all of them with `reset`. */
  | { readonly type: "log"; readonly entries: readonly LogEntry[]; readonly reset: boolean }
  | { readonly type: "presence"; readonly presence: Presence }
  | { readonly type: "reaction"; readonly reaction: ReactionEvent }
  /** For a viewer: their own answers so far, by input. */
  | { readonly type: "mine"; readonly responses: Readonly<Record<string, unknown[]>> }
  /** For a viewer: a public list of questions. */
  | { readonly type: "board"; readonly input: string; readonly items: readonly BoardItem[] }
  /** For a viewer: someone's reaction, on inputs whose reactions are public. */
  | { readonly type: "reacted"; readonly input: string; readonly emoji: string }
  /** For a viewer: an answer was accepted. */
  | { readonly type: "received"; readonly input: string };

export type LiveErrorCode =
  | "bad-message"
  | "unsupported-protocol"
  | "not-allowed"
  | "room-not-found"
  | "room-full"
  | "relay-full"
  | "too-many-messages"
  | "input-closed"
  | "invalid-response"
  | "log-full"
  | "name-required";

/** Errors that end a connection, rather than refusing one message. */
export const FATAL_ERRORS: ReadonlySet<LiveErrorCode> = new Set([
  "bad-message",
  "unsupported-protocol",
  "not-allowed",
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

/** Makes a room name from a title, like "spring-talk" from "Spring Talk!". */
export function toRoomName(title: string): string {
  const name = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return name.length > 0 ? name : "presentation";
}

/** Paths that every relay serves, under its base URL. */
export const RELAY_PATHS = {
  socket: (room: string) => `/socket/${room}`,
  audience: (room: string) => `/r/${room}`,
  remote: (room: string) => `/remote/${room}`,
} as const;
