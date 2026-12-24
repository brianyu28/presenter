import { DeckHost, getDeckChannel, runDeckCommand } from "../controller/DeckHost";
import type { LiveSession } from "../live/client/LiveSession";
import { BuildPosition, CHANNELS, CommandChannel, RemoteChannel } from "../live/protocol/channels";
import { ClientMessage, ServerMessage } from "../live/protocol/messages";
import { liveStore } from "../live/values/liveStore";
import { warnOnce } from "../utils/core/warnOnce";
import { getSpeakerNotes } from "../utils/slide/getSpeakerNotes";
import { variableStore } from "../variables/variableStore";
import { getDeckId } from "./deckId";
import { DeckEvent, DeckMessage, getNavigatorChannelName, NavigatorMessage } from "./link";

/** What the relay says that navigators show too. */
const FORWARDED: ReadonlySet<ServerMessage["type"]> = new Set([
  "log",
  "presence",
  "reaction",
  "reaction-totals",
]);

/**
 * The deck's side of its navigators, which are the deck's own page opened with `?navigator`, in
 * other windows or tabs. It tells them what's showing and passes on what the relay says, as it
 * would to a phone remote, and takes their commands.
 */
export class NavigatorBridge {
  private readonly host: DeckHost;
  private readonly deckId: string;
  private readonly channel: BroadcastChannel | null = null;
  private live: LiveSession | null = null;
  private hasNavigator = false;
  /** What was last sent on each channel, so that only changes are sent. */
  private readonly sent = new Map<string, string>();
  private sentVariablesVersion: number | null = null;

  constructor(host: DeckHost, deckId: string = getDeckId()) {
    this.host = host;
    this.deckId = deckId;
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

  /** Tells navigators what variables were set to by hand, after any are. */
  updateVariables(): void {
    const { variables } = this.host;
    if (!this.hasNavigator || variables.version === this.sentVariablesVersion) {
      return;
    }
    this.sentVariablesVersion = variables.version;
    try {
      this.post({ kind: "variables", values: variables.share() });
    } catch {
      warnOnce("The navigator can only follow variables that hold plain data, not functions.");
    }
  }

  /** Passes on what the relay said about responses, presence and reactions. */
  forward(message: ServerMessage): void {
    if (this.hasNavigator && FORWARDED.has(message.type)) {
      this.post({ kind: "server", message });
    }
  }

  private receive(data: unknown): void {
    if (typeof data !== "object" || data === null) {
      return;
    }
    const message = data as NavigatorMessage;
    if (message.kind === "find") {
      this.post({ kind: "ready" });
      return;
    }
    if (message.deck !== this.deckId) {
      return;
    }
    switch (message.kind) {
      case "join":
        this.hasNavigator = true;
        this.welcome();
        return;
      case "client":
        this.handleClientMessage(message.message);
        return;
      case "variable":
        [...variableStore.initialValues.keys()][message.index]?.set(
          message.value,
          message.duration,
        );
        return;
      case "reset-variables":
        this.host.variables.reset();
        return;
      case "action":
        if (message.action.type === "live") {
          this.live?.setLive(message.action.on === true);
        } else if (message.action.type === "take-over") {
          this.live?.takeOver();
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
    this.sentVariablesVersion = null;
    this.post({ kind: "welcome" });
    const tell = (message: ServerMessage) => this.post({ kind: "server", message });
    tell({ type: "message", channel: CHANNELS.deck, data: getDeckChannel(this.host.presentation) });
    if (this.live !== null) {
      tell({ type: "log", entries: liveStore.entries, reset: true });
      tell({ type: "reaction-totals", totals: liveStore.getReactionTotals() });
      tell({ type: "presence", presence: this.live.getStatus().presence });
    }
    this.updateVariables();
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
      joinScreen: false,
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

  private post(event: DeckEvent): void {
    const message: DeckMessage = { deck: this.deckId, ...event };
    this.channel?.postMessage(message);
  }

  private readonly onPageHide = () => this.post({ kind: "closed" });
  private readonly onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      this.post({ kind: "ready" });
    }
  };
}
