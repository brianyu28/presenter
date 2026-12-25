import {
  ClientMessage,
  CLOSE_CODES,
  isSupportedProtocol,
  JoinMessage,
  LiveErrorCode,
  RELAY_PATHS,
  ServerMessage,
  TEMPORARY_ERRORS,
} from "../protocol/messages";

/** Whether a socket is connected and has joined its room. */
export type LiveSocketStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  /** Refused for a reason that can pass, like a talk that hasn't started, so it keeps trying. */
  | "waiting"
  | "refused"
  | "closed";

/** Why the relay refused a socket, or ended it because another one replaced it. */
export interface LiveSocketError {
  readonly code: LiveErrorCode | "replaced";
  readonly message: string;
}

const REPLACED: LiveSocketError = {
  code: "replaced",
  message: "This presentation is live in another window, and only one can be live at a time.",
};

export interface LiveSocketOptions {
  /** The socket's address, like `wss://live.example.com/socket/spring-talk`. */
  readonly url: string;
  /** Returns the join message to send each time the socket connects. */
  readonly join: () => JoinMessage | Promise<JoinMessage>;
  readonly onMessage: (message: ServerMessage) => void;
  readonly onStatus?: (status: LiveSocketStatus, error: LiveSocketError | null) => void;
  /** Starts disconnected, until `resume`. */
  readonly paused?: boolean;
}

const PING_INTERVAL = 30_000;
/** How long to wait for a pong before treating the connection as dropped. */
const PONG_TIMEOUT = 10_000;
/** How long to wait for one when checking the connection, which is while someone is using it. */
const CHECK_TIMEOUT = 2500;
/** How long the relay has to answer when joining, after the socket starts to connect. */
const JOIN_TIMEOUT = 15_000;
/** How often to try again while waiting, before some randomness. */
const WAITING_DELAY = 10_000;
const MIN_RETRY_DELAY = 500;
const MAX_RETRY_DELAY = 15_000;

/**
 * A WebSocket to a relay that joins its room, pings to notice dropped connections, and reconnects
 * with backoff, so that phones and laptops recover from flaky Wi-Fi and relay restarts.
 */
export class LiveSocket {
  private readonly options: LiveSocketOptions;
  private socket: WebSocket | null = null;
  private status: LiveSocketStatus = "connecting";
  private retries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private pongDeadline = 0;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private lastError: LiveSocketError | null = null;
  private isStopped = false;
  private isPaused: boolean;
  private readonly onOnline = () => this.reconnectNow();
  private readonly onVisible = () => {
    if (document.visibilityState === "visible") {
      this.reconnectNow();
    }
  };

  constructor(options: LiveSocketOptions) {
    this.options = options;
    this.isPaused = options.paused === true;
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
      document.addEventListener("visibilitychange", this.onVisible);
    }
    if (this.isPaused) {
      this.status = "closed";
    } else {
      this.connect();
    }
  }

  get isConnected(): boolean {
    return this.status === "connected";
  }

  /** Sends a message if connected, returning whether it was sent. */
  send(message: ClientMessage): boolean {
    if (this.status !== "connected" || this.socket?.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(message));
    return true;
  }

  /** Closes the socket for good. */
  close(): void {
    this.isStopped = true;
    this.clearTimers();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
      document.removeEventListener("visibilitychange", this.onVisible);
    }
    this.disconnect();
  }

  /** Disconnects until `resume` is called, like while a talk isn't live. */
  pause(): void {
    if (this.isStopped || this.isPaused) {
      return;
    }
    this.isPaused = true;
    this.disconnect();
  }

  /** Connects again after `pause`. */
  resume(): void {
    if (this.isStopped || !this.isPaused) {
      return;
    }
    this.isPaused = false;
    this.retries = 0;
    this.lastError = null;
    this.setStatus("connecting");
    this.connect();
  }

  /** Reconnects straight away if disconnected, like when a phone wakes up. */
  reconnectNow(): void {
    if (this.isStopped || this.isPaused || this.status === "refused") {
      return;
    }
    if (this.socket === null || this.socket.readyState === WebSocket.CLOSED) {
      this.retries = 0;
      this.connect();
    } else if (this.status === "connected") {
      this.ping();
    }
  }

  /**
   * Finds out within a few seconds whether the connection has dropped without closing, like after
   * sending something that someone is waiting to see the result of.
   */
  check(): void {
    this.ping(CHECK_TIMEOUT);
  }

  /** Tries again now, after being refused or while waiting, like with a new secret. */
  retry(): void {
    if (this.isStopped || this.isPaused) {
      return;
    }
    this.retries = 0;
    this.lastError = null;
    this.drop();
    this.setStatus("connecting");
    this.connect();
  }

  /** Lets go of the socket without waiting for it to close, which a dropped connection never does. */
  private drop(): void {
    const { socket } = this;
    this.socket = null;
    socket?.close();
  }

  private disconnect(): void {
    this.clearTimers();
    this.socket?.close(1000);
    this.socket = null;
    this.setStatus("closed");
  }

  private connect(): void {
    this.clearTimers();
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.options.url);
    } catch (error) {
      console.error("Live: couldn't connect to the relay:", error);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    this.joinTimer = setTimeout(() => this.reconnectAfterTimeout(), JOIN_TIMEOUT);

    socket.addEventListener("open", async () => {
      if (this.socket !== socket) {
        return;
      }
      const join = await this.options.join();
      if (this.socket === socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(join));
      }
    });

    socket.addEventListener("message", (event) => {
      if (this.socket !== socket || typeof event.data !== "string") {
        return;
      }
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      this.handleMessage(message);
    });

    socket.addEventListener("close", (event) => {
      if (this.socket !== socket) {
        return;
      }
      this.socket = null;
      this.clearTimers();
      if (this.isStopped || this.isPaused) {
        return;
      }
      if (event.code === CLOSE_CODES.refused || event.code === CLOSE_CODES.replaced) {
        if (event.code === CLOSE_CODES.replaced) {
          this.lastError = REPLACED;
        }
        const code = this.lastError?.code;
        if (code !== undefined && code !== "replaced" && TEMPORARY_ERRORS.has(code)) {
          this.waitToRetry();
        } else {
          this.setStatus("refused");
        }
        return;
      }
      this.scheduleReconnect();
    });
  }

  private reconnectAfterTimeout(): void {
    this.clearTimers();
    this.drop();
    this.scheduleReconnect();
  }

  private handleMessage(message: ServerMessage): void {
    switch (message.type) {
      case "hello":
        if (!isSupportedProtocol(message.protocol)) {
          this.lastError = {
            code: "unsupported-protocol",
            message: "This relay is out of date. Update it to use it with this presentation.",
          };
          this.clearTimers();
          this.drop();
          this.setStatus("refused");
          return;
        }
        this.clearTimers();
        this.retries = 0;
        this.lastError = null;
        this.setStatus("connected");
        this.startPinging();
        break;
      case "pong":
        if (this.pongTimer !== null) {
          clearTimeout(this.pongTimer);
          this.pongTimer = null;
        }
        return;
      case "error":
        this.lastError = { code: message.code, message: message.message };
        break;
    }
    this.options.onMessage(message);
  }

  private startPinging(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
    }
    this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL);
  }

  private ping(timeout: number = PONG_TIMEOUT): void {
    if (!this.send({ type: "ping" })) {
      return;
    }
    const deadline = Date.now() + timeout;
    if (this.pongTimer !== null) {
      if (this.pongDeadline <= deadline) {
        return;
      }
      clearTimeout(this.pongTimer);
    }
    this.pongDeadline = deadline;
    this.pongTimer = setTimeout(() => {
      // No answer, so the connection dropped without closing
      this.reconnectAfterTimeout();
    }, timeout);
  }

  private waitToRetry(): void {
    this.setStatus("waiting");
    const delay = WAITING_DELAY * (0.5 + Math.random() * 0.5);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  private scheduleReconnect(): void {
    if (this.status !== "waiting") {
      this.setStatus(
        this.retries === 0 && this.status === "connecting" ? "connecting" : "reconnecting",
      );
    }
    const delay = Math.min(MAX_RETRY_DELAY, MIN_RETRY_DELAY * 2 ** this.retries);
    this.retries++;
    // Spread out reconnections, so that a restarted relay isn't hit by everyone at once
    const jitter = delay * (0.5 + Math.random() * 0.5);
    this.retryTimer = setTimeout(() => this.connect(), jitter);
  }

  private clearTimers(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongTimer !== null) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
    if (this.joinTimer !== null) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
  }

  private setStatus(status: LiveSocketStatus): void {
    if (this.status === status) {
      return;
    }
    this.status = status;
    const hasError = status === "refused" || status === "waiting";
    this.options.onStatus?.(status, hasError ? this.lastError : null);
  }
}

/** Returns a socket's address from a relay's base URL, which can be http(s) or ws(s). */
export function getSocketUrl(relayUrl: string, room: string): string {
  return getRelayUrl(relayUrl, RELAY_PATHS.socket(room), "ws");
}

/** Returns a relay's page address from its base URL, as http(s). */
export function getPageUrl(relayUrl: string, path: string): string {
  return getRelayUrl(relayUrl, path, "http");
}

function getRelayUrl(relayUrl: string, path: string, scheme: "ws" | "http"): string {
  const url = new URL(relayUrl);
  const isSecure = url.protocol === "https:" || url.protocol === "wss:";
  url.protocol = isSecure ? `${scheme}s:` : `${scheme}:`;
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${path}`;
  url.search = "";
  url.hash = "";
  return url.toString();
}
