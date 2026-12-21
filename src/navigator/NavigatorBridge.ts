import type { LiveSession } from "../live/client/LiveSession";
import type { LiveInput } from "../live/inputs/LiveInput";
import {
  BuildPosition,
  CHANNELS,
  CommandChannel,
  DeckChannel,
  RemoteChannel,
} from "../live/protocol/channels";
import { ClientMessage, ServerMessage } from "../live/protocol/messages";
import { liveStore } from "../live/values/liveStore";
import { Presentation } from "../types/Presentation";
import { getSpeakerNotes } from "../utils/slide/getSpeakerNotes";
import { DeckMessage, getNavigatorChannelName, NavigatorMessage } from "./link";

/** What controlling a deck needs from the renderer that's presenting it. */
export interface DeckHost {
  readonly presentation: Presentation;
  /** The build that's showing, once any animation to it has finished. */
  position(): BuildPosition;
  next(position: BuildPosition): BuildPosition | null;
  goNext(skipBuilds: boolean): void;
  goPrevious(skipBuilds: boolean): void;
  goTo(position: BuildPosition): void;
  /** Returns a slide's input objects as they are at a build. */
  inputsAt(position: BuildPosition): readonly LiveInput[];
}

/** The deck's outline, for remotes and navigators. */
export function getDeckChannel(presentation: Presentation): DeckChannel {
  return {
    title: presentation.title || null,
    slides: presentation.slides.map((slide) => ({
      title: slide.title || null,
      builds: slide.animations.length + 1,
    })),
  };
}

/** Moves a deck for a command from a remote or navigator. */
export function runDeckCommand(host: DeckHost, command: CommandChannel): void {
  switch (command.action) {
    case "next":
      host.goNext(command.skip === true);
      return;
    case "previous":
      host.goPrevious(command.skip === true);
      return;
    case "goto":
      if (Number.isInteger(command.slide) && Number.isInteger(command.build)) {
        host.goTo({ slide: command.slide, build: command.build });
      }
      return;
    default:
      return;
  }
}

/**
 * The deck's side of its navigators, which are the deck's own page opened with `?navigator`, in
 * other windows or tabs. It tells them what's showing and passes on what the relay says, as it
 * would to a phone remote, and takes their commands.
 */
export class NavigatorBridge {
  private readonly host: DeckHost;
  private readonly channel: BroadcastChannel | null = null;
  private live: LiveSession | null = null;
  private hasNavigator = false;
  /** What was last sent on each channel, so that only changes are sent. */
  private readonly sent = new Map<string, string>();

  constructor(host: DeckHost) {
    this.host = host;
    if (typeof BroadcastChannel === "undefined") {
      return;
    }
    this.channel = new BroadcastChannel(getNavigatorChannelName(host.presentation));
    this.channel.addEventListener("message", (event) => this.receive(event.data));
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("pageshow", this.onPageShow);
    this.post({ kind: "ready" });
  }

  close(): void {
    if (this.channel === null) {
      return;
    }
    this.post({ kind: "closed" });
    this.channel.close();
    window.removeEventListener("pagehide", this.onPageHide);
    window.removeEventListener("pageshow", this.onPageShow);
  }

  /** Uses the deck's live talk, once it starts. */
  setLive(live: LiveSession | null): void {
    this.live = live;
    if (this.hasNavigator) {
      this.welcome();
    }
  }

  /** Tells navigators what's showing, after a build settles or a live talk changes. */
  update(): void {
    if (!this.hasNavigator) {
      return;
    }
    const position = this.host.position();
    this.publish(CHANNELS.state, position);
    this.publish(CHANNELS.remote, this.live?.getRemoteChannel(position) ?? this.remote(position));
    const session = this.live?.getStatus() ?? null;
    const sessionText = JSON.stringify(session);
    if (this.sent.get("session") !== sessionText) {
      this.sent.set("session", sessionText);
      this.post({ kind: "session", session });
    }
  }

  /** Passes on what the relay said about responses, presence and reactions. */
  forward(message: ServerMessage): void {
    if (
      this.hasNavigator &&
      (message.type === "log" || message.type === "presence" || message.type === "reaction")
    ) {
      this.post({ kind: "server", message });
    }
  }

  private receive(data: unknown): void {
    if (typeof data !== "object" || data === null) {
      return;
    }
    const message = data as NavigatorMessage;
    switch (message.kind) {
      case "join":
        this.hasNavigator = true;
        this.welcome();
        return;
      case "client":
        this.handleClientMessage(message.message);
        return;
      case "action":
        if (message.action.type === "live") {
          this.live?.setLive(message.action.on === true);
        } else if (message.action.type === "tunnel") {
          this.live?.setTunnel(message.action.on === true);
        } else if (message.action.type === "credential") {
          this.live?.useCredential(String(message.action.text));
        }
        return;
      default:
        return;
    }
  }

  /** Sends a navigator that just joined everything it needs. */
  private welcome(): void {
    this.sent.clear();
    this.post({ kind: "welcome" });
    const tell = (message: ServerMessage) => this.post({ kind: "server", message });
    tell({ type: "message", channel: CHANNELS.deck, data: getDeckChannel(this.host.presentation) });
    if (this.live !== null) {
      tell({ type: "log", entries: liveStore.entries, reset: true });
      tell({ type: "presence", presence: this.live.getStatus().presence });
    }
    this.update();
  }

  private handleClientMessage(message: ClientMessage): void {
    if (typeof message !== "object" || message === null) {
      return;
    }
    if (message.type === "publish" && message.channel === CHANNELS.command) {
      const command = message.data as CommandChannel;
      if (typeof command !== "object" || command === null) {
        return;
      }
      if (command.action === "input" || command.action === "sample-data") {
        this.live?.handleCommand(command);
      } else {
        runDeckCommand(this.host, command);
      }
    } else if (message.type === "review" || message.type === "clear") {
      this.live?.sendToRelay(message);
    }
  }

  /** What a navigator shows for a build, when the deck isn't live. */
  private remote(position: BuildPosition): RemoteChannel {
    const slide = this.host.presentation.slides[position.slide];
    return {
      ...position,
      next: this.host.next(position),
      notes: slide === undefined ? null : getSpeakerNotes(slide, position.build),
      inputs: [],
      sampleData: false,
      audienceUrl: null,
    };
  }

  private publish(channel: string, data: unknown): void {
    const text = JSON.stringify(data);
    if (this.sent.get(channel) === text) {
      return;
    }
    this.sent.set(channel, text);
    this.post({ kind: "server", message: { type: "message", channel, data } });
  }

  private post(message: DeckMessage): void {
    this.channel?.postMessage(message);
  }

  private readonly onPageHide = () => this.post({ kind: "closed" });
  private readonly onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      this.post({ kind: "ready" });
    }
  };
}
