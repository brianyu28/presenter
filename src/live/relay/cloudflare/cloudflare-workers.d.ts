/**
 * The parts of Cloudflare's runtime that the relay uses, so that building Presenter.js doesn't need
 * Cloudflare's own types. Projects that deploy the relay use those instead.
 */
declare module "cloudflare:workers" {
  interface Storage {
    get<T>(key: string): Promise<T | undefined>;
    list<T>(options: { prefix: string }): Promise<Map<string, T>>;
    put(entries: Record<string, unknown>): Promise<void>;
    delete(keys: string[]): Promise<number>;
    deleteAll(): Promise<void>;
    getAlarm(): Promise<number | null>;
    setAlarm(time: number): Promise<void>;
    deleteAlarm(): Promise<void>;
  }

  interface State {
    readonly storage: Storage;
    waitUntil(promise: Promise<unknown>): void;
    acceptWebSocket(socket: WebSocket): void;
    getWebSockets(): WebSocket[];
    setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
  }

  export abstract class DurableObject<Env = unknown> {
    protected ctx: State;
    protected env: Env;
    constructor(ctx: State, env: Env);
  }
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
}

interface WebSocket {
  accept(): void;
  serializeAttachment(attachment: unknown): void;
  deserializeAttachment(): unknown;
}

interface ResponseInit {
  webSocket?: WebSocket;
}
