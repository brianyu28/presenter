import type { DeckEvent, DeckMessage, NavigatorMessage, NavigatorRequest } from "../link";

/** How long to wait for a deck to answer before saying that it isn't open, in milliseconds. */
const ANSWER_TIMEOUT = 1500;
/** How long a deck has to come back, like while it reloads, before looking for another one. */
const RETURN_TIMEOUT = 4000;

interface Callbacks {
  /** Called when a deck answers, with whether it's a different one from the last. */
  readonly onOpen: (isNew: boolean) => void;
  /** Called when the deck closes, or when none is open. */
  readonly onClosed: () => void;
  /** Called with what the deck says while it's open. */
  readonly onMessage: (
    message: Extract<DeckEvent, { kind: "server" | "session" | "variables" }>,
  ) => void;
}

/**
 * A navigator's link to its deck. The same deck can be open in several tabs, so this follows one of
 * them: the one that opened the navigator, or else the first to answer. If that one closes, it
 * follows another until the first is back.
 */
export class DeckLink {
  /** The deck to follow, or `null` while looking for one. */
  private deck: string | null;
  private isOpen = false;
  private lastOpen: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly channel: BroadcastChannel | null,
    private readonly opener: string | null,
    private readonly callbacks: Callbacks,
  ) {
    this.deck = opener;
    channel?.addEventListener("message", (event) => this.receive(event.data as DeckMessage));
    this.connect();
  }

  /** Asks the deck to answer, or any deck if there's none to follow. */
  connect(): void {
    if (this.deck === null) {
      this.post({ deck: null, kind: "find" });
    } else {
      this.post({ deck: this.deck, kind: "join" });
    }
    this.wait(ANSWER_TIMEOUT);
  }

  /** Sends the deck a message, returning whether it's open. */
  send(request: NavigatorRequest): boolean {
    if (!this.isOpen || this.deck === null) {
      return false;
    }
    this.post({ deck: this.deck, ...request });
    return true;
  }

  close(): void {
    this.stopWaiting();
    this.channel?.close();
  }

  private receive(message: DeckMessage | null): void {
    if (typeof message?.deck !== "string") {
      return;
    }
    if (message.kind === "ready" && (this.deck === null || message.deck === this.opener)) {
      this.deck = message.deck;
    }
    if (message.deck !== this.deck) {
      if (message.kind === "ready" && this.isOpen) {
        // Another tab, or the same deck after its browser quit without saying that it closed
        this.connect();
      }
      return;
    }
    switch (message.kind) {
      case "ready":
        this.connect();
        return;
      case "welcome": {
        const isNew = this.lastOpen !== this.deck;
        this.stopWaiting();
        this.isOpen = true;
        this.lastOpen = this.deck;
        this.callbacks.onOpen(isNew);
        return;
      }
      case "closed":
        this.isOpen = false;
        this.callbacks.onClosed();
        this.wait(RETURN_TIMEOUT);
        return;
      default:
        if (this.isOpen) {
          this.callbacks.onMessage(message);
        }
    }
  }

  /** Waits for the deck, then looks for another, then says that none is open. */
  private wait(timeout: number): void {
    this.stopWaiting();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.isOpen = false;
      if (this.deck === null) {
        this.callbacks.onClosed();
      } else {
        this.deck = null;
        this.connect();
      }
    }, timeout);
  }

  private stopWaiting(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private post(message: NavigatorMessage): void {
    this.channel?.postMessage(message);
  }
}
