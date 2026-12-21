import { createHash } from "crypto";
import { IncomingMessage } from "http";
import { Socket } from "net";
import { Duplex } from "stream";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const PING_INTERVAL = 30_000;

const OPCODES = {
  continuation: 0x0,
  text: 0x1,
  binary: 0x2,
  close: 0x8,
  ping: 0x9,
  pong: 0xa,
} as const;

export interface WebSocketConnectionOptions {
  /** Longest message to accept, in bytes. Longer ones close the connection. */
  readonly maxMessageBytes: number;
  readonly onMessage: (text: string) => void;
  readonly onClose: () => void;
}

/**
 * A server-side WebSocket, enough for the live relay: text messages, pings, and closing. Written
 * here so that the relay needs no packages.
 */
export class WebSocketConnection {
  private buffer: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private fragmentBytes = 0;
  private isClosed = false;
  private isAlive = true;
  private readonly pingTimer: ReturnType<typeof setInterval>;

  private constructor(
    private readonly socket: Duplex,
    private readonly options: WebSocketConnectionOptions,
  ) {
    socket.on("data", (data: Buffer) => this.receive(data));
    socket.on("close", () => this.finish());
    socket.on("end", () => this.finish());
    socket.on("error", () => this.finish());

    // Ping now and then, so that connections that dropped without closing are noticed
    this.pingTimer = setInterval(() => {
      if (!this.isAlive) {
        this.socket.destroy();
        this.finish();
        return;
      }
      this.isAlive = false;
      this.writeFrame(OPCODES.ping, Buffer.alloc(0));
    }, PING_INTERVAL);
  }

  /**
   * Completes a WebSocket handshake for an upgrade request, or refuses it with a 400. Returns the
   * connection, or `null` if it was refused.
   */
  static accept(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    options: WebSocketConnectionOptions,
  ): WebSocketConnection | null {
    const key = request.headers["sec-websocket-key"];
    const isWebSocket = request.headers.upgrade?.toLowerCase() === "websocket";
    if (
      typeof key !== "string" ||
      !isWebSocket ||
      request.headers["sec-websocket-version"] !== "13"
    ) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return null;
    }

    const accept = createHash("sha1")
      .update(key + GUID)
      .digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );
    if (socket instanceof Socket) {
      socket.setNoDelay(true);
    }

    const connection = new WebSocketConnection(socket, options);
    if (head.length > 0) {
      connection.receive(head);
    }
    return connection;
  }

  send(text: string): void {
    if (!this.isClosed) {
      this.writeFrame(OPCODES.text, Buffer.from(text, "utf8"));
    }
  }

  close(code: number = 1000, reason: string = ""): void {
    if (this.isClosed) {
      return;
    }
    const reasonBytes = Buffer.from(reason, "utf8").subarray(0, 120);
    const payload = Buffer.alloc(2 + reasonBytes.length);
    payload.writeUInt16BE(code, 0);
    reasonBytes.copy(payload, 2);
    this.writeFrame(OPCODES.close, payload);
    this.socket.end();
    this.finish();
  }

  private finish(): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    clearInterval(this.pingTimer);
    this.options.onClose();
  }

  private receive(data: Buffer): void {
    this.isAlive = true;
    this.buffer = this.buffer.length === 0 ? data : Buffer.concat([this.buffer, data]);

    while (!this.isClosed) {
      const frame = this.readFrame();
      if (frame === null) {
        return;
      }
      this.handleFrame(frame.fin, frame.opcode, frame.payload);
    }
  }

  /** Reads one frame from the buffer, or returns `null` if it hasn't all arrived. */
  private readFrame(): { fin: boolean; opcode: number; payload: Buffer } | null {
    const { buffer } = this;
    if (buffer.length < 2) {
      return null;
    }
    const first = buffer[0]!;
    const second = buffer[1]!;
    const isMasked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;

    if (length === 126) {
      if (buffer.length < 4) {
        return null;
      }
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) {
        return null;
      }
      length = buffer.readUInt32BE(2) * 2 ** 32 + buffer.readUInt32BE(6);
      offset = 10;
    }

    if (!isMasked) {
      this.close(1002, "Frames from clients must be masked");
      return null;
    }
    if (length > this.options.maxMessageBytes) {
      this.close(1009, "Message too long");
      return null;
    }
    if (buffer.length < offset + 4 + length) {
      return null;
    }

    const mask = buffer.subarray(offset, offset + 4);
    const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
    for (let i = 0; i < payload.length; i++) {
      payload[i] = payload[i]! ^ mask[i % 4]!;
    }
    this.buffer = buffer.subarray(offset + 4 + length);
    return { fin: (first & 0x80) !== 0, opcode: first & 0x0f, payload };
  }

  private handleFrame(fin: boolean, opcode: number, payload: Buffer): void {
    switch (opcode) {
      case OPCODES.text:
      case OPCODES.binary:
      case OPCODES.continuation: {
        if (opcode !== OPCODES.continuation) {
          this.fragments = [];
          this.fragmentBytes = 0;
        }
        this.fragments.push(payload);
        this.fragmentBytes += payload.length;
        if (this.fragmentBytes > this.options.maxMessageBytes) {
          this.close(1009, "Message too long");
          return;
        }
        if (fin) {
          const message = Buffer.concat(this.fragments).toString("utf8");
          this.fragments = [];
          this.fragmentBytes = 0;
          this.options.onMessage(message);
        }
        return;
      }
      case OPCODES.ping:
        this.writeFrame(OPCODES.pong, payload);
        return;
      case OPCODES.pong:
        return;
      case OPCODES.close:
        this.close(payload.length >= 2 ? payload.readUInt16BE(0) : 1000);
        return;
      default:
        this.close(1003, "Unsupported frame");
    }
  }

  private writeFrame(opcode: number, payload: Buffer): void {
    if (this.socket.destroyed) {
      return;
    }
    const { length } = payload;
    const header = Buffer.alloc(length < 126 ? 2 : length < 65536 ? 4 : 10);
    header[0] = 0x80 | opcode;
    if (length < 126) {
      header[1] = length;
    } else if (length < 65536) {
      header[1] = 126;
      header.writeUInt16BE(length, 2);
    } else {
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(length), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }
}
