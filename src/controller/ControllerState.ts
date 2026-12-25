import type { LiveSocketError, LiveSocketStatus } from "../live/client/LiveSocket";
import {
  BuildPosition,
  CHANNELS,
  CommandChannel,
  DeckChannel,
  PreviewChannel,
  RemoteChannel,
} from "../live/protocol/channels";
import { LogEntry, ResponseLog } from "../live/protocol/log";
import {
  ClientMessage,
  Presence,
  ReactionEvent,
  ReviewChange,
  ServerMessage,
} from "../live/protocol/messages";

/** Reactions to an input: how many there have been, and the latest since the controller connected. */
export interface ReactionRecord {
  readonly totals: Map<string, number>;
  readonly recent: ReactionEvent[];
}

/** What changed: a part of the state, or the responses to an input (`null` for all of them). */
export type ControllerChange =
  | "deck"
  | "position"
  | "remote"
  | "preview"
  | "presence"
  | "connection"
  | { readonly input: string | null };

/**
 * What a controller of the deck knows: the phone remote, which hears from the deck through the
 * relay, and the navigator, which hears from it in the same browser. Both get the same messages,
 * so they share this.
 */
export class ControllerState {
  deck: DeckChannel | null = null;
  position: BuildPosition | null = null;
  remote: RemoteChannel | null = null;
  preview: PreviewChannel | null = null;
  presence: Presence | null = null;
  log = new ResponseLog();
  readonly reactions = new Map<string, ReactionRecord>();
  connection: LiveSocketStatus = "connecting";
  refusal: LiveSocketError | null = null;

  private isRelayConnected = true;
  private readonly send: (message: ClientMessage) => boolean;
  private readonly listeners = new Set<(change: ControllerChange) => void>();
  /** Names this connection in its commands, since each one's are timed apart from the others'. */
  private id = randomId();

  constructor(send: (message: ClientMessage) => boolean) {
    this.send = send;
  }

  subscribe(listener: (change: ControllerChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts over after connecting, keeping what's showing until the deck says otherwise. */
  reset(): void {
    this.id = randomId();
    this.refusal = null;
    this.reactions.clear();
    this.emit({ input: null });
  }

  setConnection(
    connection: LiveSocketStatus,
    refusal: ControllerState["refusal"] = this.refusal,
  ): void {
    this.connection = connection;
    this.refusal = refusal;
    this.emit("connection");
  }

  get isConnected(): boolean {
    return this.connection === "connected";
  }

  /** Whether responses can be reviewed and cleared, which the relay does. */
  get canModerate(): boolean {
    return this.isConnected && this.isRelayConnected;
  }

  /** Says whether a deck that's connected to this controller is connected to its relay. */
  setRelayConnected(isConnected: boolean): void {
    if (this.isRelayConnected !== isConnected) {
      this.isRelayConnected = isConnected;
      this.emit("connection");
    }
  }

  receive(message: ServerMessage): void {
    switch (message.type) {
      case "hello":
        this.reset();
        return;
      case "message":
        this.receiveChannel(message.channel, message.data);
        return;
      case "log":
        if (message.reset) {
          this.log = new ResponseLog(message.entries);
          this.emit({ input: null });
        } else {
          for (const entry of message.entries) {
            if (this.log.add(entry)) {
              this.emit({ input: this.inputOf(entry) });
            }
          }
        }
        return;
      case "presence":
        this.presence = message.presence;
        this.emit("presence");
        return;
      case "reaction-totals": {
        const before = new Map(this.reactions);
        this.reactions.clear();
        for (const [input, totals] of Object.entries(message.totals)) {
          this.reactions.set(input, {
            totals: new Map(Object.entries(totals)),
            recent: before.get(input)?.recent ?? [],
          });
        }
        this.emit({ input: null });
        return;
      }
      case "reaction": {
        const { input } = message.reaction;
        let record = this.reactions.get(input);
        if (record === undefined) {
          record = { totals: new Map(), recent: [] };
          this.reactions.set(input, record);
        }
        record.totals.set(
          message.reaction.emoji,
          (record.totals.get(message.reaction.emoji) ?? 0) + 1,
        );
        record.recent.unshift(message.reaction);
        record.recent.length = Math.min(record.recent.length, 6);
        this.emit({ input });
        return;
      }
      default:
        return;
    }
  }

  /** Sends the deck a command, returning whether it was sent. */
  command(data: CommandChannel): boolean {
    // With when it was sent, so that the presentation can ignore one that arrives much later
    return this.publish(CHANNELS.command, { ...data, sent: Date.now(), from: this.id });
  }

  publish(channel: string, data: unknown): boolean {
    return this.send({ type: "publish", channel, to: "presenter", data });
  }

  review(entry: number, change: ReviewChange): boolean {
    return this.canModerate && this.send({ type: "review", entry, ...change });
  }

  /** Clears an input's responses, or every input's with `null`. */
  clear(input: string | null): boolean {
    return this.canModerate && this.send({ type: "clear", input });
  }

  private receiveChannel(channel: string, data: unknown): void {
    if (typeof data !== "object" || data === null) {
      return;
    }
    switch (channel) {
      case CHANNELS.deck:
        this.deck = data as DeckChannel;
        this.emit("deck");
        return;
      case CHANNELS.state:
        this.position = data as BuildPosition;
        this.emit("position");
        return;
      case CHANNELS.remote:
        this.remote = data as RemoteChannel;
        this.position = { slide: this.remote.slide, build: this.remote.build };
        this.emit("remote");
        return;
      case CHANNELS.preview:
        this.preview = data as PreviewChannel;
        this.emit("preview");
        return;
      default:
        return;
    }
  }

  private inputOf(entry: LogEntry): string | null {
    switch (entry.kind) {
      case "response":
      case "clear":
        return entry.input;
      default:
        return this.log.inputOf(entry.entry);
    }
  }

  private emit(change: ControllerChange): void {
    for (const listener of this.listeners) {
      listener(change);
    }
  }
}

function randomId(): string {
  return Math.random().toString(36).slice(2);
}

/** The title of a slide, or its number if it has none. */
export function slideTitle(deck: DeckChannel | null, slide: number): string {
  return deck?.slides[slide]?.title ?? `Slide ${slide + 1}`;
}
