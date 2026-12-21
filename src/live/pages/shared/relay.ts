import { getSocketUrl, LiveSocketStatus } from "../../client/LiveSocket";
import { h, icon, ICONS } from "./dom";

export interface RelayLocation {
  /** The relay's base URL, which may include a path, like `https://example.com/live`. */
  readonly base: string;
  readonly room: string;
  readonly socketUrl: string;
}

/**
 * Finds the relay and the room from the page's address. Pages are served at `<base>/r/<room>` and
 * `<base>/remote/<room>`, where the base may have a path of its own.
 */
export function getRelayLocation(): RelayLocation | null {
  const match = /^(.*)\/(?:r|remote)\/([^/]+)\/?$/.exec(location.pathname);
  if (match === null) {
    return null;
  }
  let room: string;
  try {
    room = decodeURIComponent(match[2] ?? "");
  } catch {
    return null;
  }
  const base = `${location.origin}${match[1] ?? ""}`;
  return { base, room, socketUrl: getSocketUrl(base, room) };
}

const STATUS_LABELS: Record<LiveSocketStatus, string> = {
  connecting: "Connecting…",
  connected: "Live",
  reconnecting: "Reconnecting…",
  refused: "Not connected",
  closed: "Not connected",
};

/** A small dot and label for a socket's status. */
export function createStatus(): {
  readonly element: HTMLElement;
  set(status: LiveSocketStatus): void;
} {
  const label = h("span", { class: "status-label" });
  const element = h(
    "span",
    { class: "status", role: "status" },
    h("span", { class: "status-dot" }),
    label,
  );
  const set = (status: LiveSocketStatus) => {
    element.dataset.status = status;
    label.textContent = STATUS_LABELS[status];
  };
  set("connecting");
  return { element, set };
}

/** The refusal to show when the relay closes a socket without saying why. */
export const ENDED = { code: "not-allowed", message: "The relay ended the connection." } as const;

/** A full-page message, like when the relay refuses the socket, with Try again if it can retry. */
export function notice(
  mark: keyof typeof ICONS,
  heading: string,
  text: string,
  retry: (() => void) | null,
): HTMLElement {
  return h(
    "div",
    { class: "notice", role: "alert" },
    h("div", { class: "notice-mark" }, icon(mark)),
    h("h2", null, heading),
    h("p", null, text),
    retry ? h("button", { class: "button", type: "button", onclick: retry }, "Try again") : null,
  );
}

/** Makes a random id for a viewer, 22 base64url characters long. */
export function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
