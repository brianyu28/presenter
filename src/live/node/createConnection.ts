import { WebSocket } from "ws";

import { RelayConnection } from "../relay/LiveRoom";

/** How long a client has to join a room after connecting, in milliseconds. */
export const JOIN_TIMEOUT = 10_000;
const PING_INTERVAL = 30_000;
/** How long a client has to answer when the relay closes its connection, in milliseconds. */
const CLOSE_TIMEOUT = 5000;
/**
 * How much can wait to be sent to a client before it's disconnected, in bytes, so that ones that
 * stop reading don't use up the relay's memory. Presenters and remotes are sent whole logs at once.
 */
const MAX_WAITING_BYTES = { viewer: 2 * 1024 * 1024, control: 64 * 1024 * 1024 };

/** Wraps a WebSocket for a room, disconnecting it if its client is gone or can't keep up. */
export function createConnection(webSocket: WebSocket): RelayConnection {
  let isAlive = true;
  const pingTimer = setInterval(() => {
    if (!isAlive) {
      webSocket.terminate();
      return;
    }
    isAlive = false;
    webSocket.ping();
  }, PING_INTERVAL);
  webSocket.on("pong", () => (isAlive = true));
  webSocket.on("message", () => (isAlive = true));
  webSocket.on("close", () => clearInterval(pingTimer));
  // It closes by itself after an error, like a malformed frame
  webSocket.on("error", () => {});

  const connection: RelayConnection = {
    info: null,
    send(text) {
      if (webSocket.readyState !== WebSocket.OPEN) {
        return;
      }
      const { info } = connection;
      const limit = MAX_WAITING_BYTES[info?.role === "viewer" ? "viewer" : "control"];
      if (webSocket.bufferedAmount > limit) {
        webSocket.terminate();
        return;
      }
      webSocket.send(text);
    },
    close(code, reason) {
      webSocket.close(code, reason);
      setTimeout(() => webSocket.terminate(), CLOSE_TIMEOUT).unref();
    },
  };
  return connection;
}
