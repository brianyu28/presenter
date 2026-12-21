import type { LiveSessionStatus } from "../live/client/LiveSession";
import type { ClientMessage, ServerMessage } from "../live/protocol/messages";
import { Presentation } from "../types/Presentation";

/**
 * The navigator is the deck's own page with this in its address, like `/?navigator`, so that it
 * can draw the deck's slides itself.
 */
export const NAVIGATOR_PARAMETER = "navigator";

/** Where the navigator's window was last, which its page saves for the deck to open it there. */
export const NAVIGATOR_BOUNDS_KEY = "presenter.navigator.bounds";

/** Messages from a deck to its navigators, over a `BroadcastChannel`. */
export type DeckMessage =
  /** The deck started, like after reloading, so navigators should join again. */
  | { readonly kind: "ready" }
  /** The deck heard a navigator join; what's showing follows. */
  | { readonly kind: "welcome" }
  /** The deck's page is closing. */
  | { readonly kind: "closed" }
  /** What the deck would tell a phone remote: channels, responses, presence and reactions. */
  | { readonly kind: "server"; readonly message: ServerMessage }
  /** The deck's live talk, or `null` if it isn't live. */
  | { readonly kind: "session"; readonly session: LiveSessionStatus | null };

/** Messages from a navigator to its deck. */
export type NavigatorMessage =
  | { readonly kind: "join" }
  /** What a phone remote would send the relay: commands, and reviews of responses. */
  | { readonly kind: "client"; readonly message: ClientMessage }
  | { readonly kind: "action"; readonly action: SessionAction };

/** Things only the presenter's own computer can do to a live talk. */
export type SessionAction =
  | { readonly type: "live"; readonly on: boolean }
  | { readonly type: "tunnel"; readonly on: boolean }
  | { readonly type: "credential"; readonly text: string };

/** The channel that a deck and its navigators talk over, by page and title. */
export function getNavigatorChannelName(presentation: Presentation): string {
  return `presenter.navigator:${location.pathname}|${presentation.title}`;
}

/** Whether this page is a deck's navigator rather than the deck. */
export function isNavigatorPage(): boolean {
  return new URLSearchParams(location.search).has(NAVIGATOR_PARAMETER);
}

/** The address of this deck's navigator, keeping the rest of the deck's address. */
export function getNavigatorUrl(): string {
  const url = new URL(location.href);
  url.hash = "";
  const search = url.searchParams.toString();
  url.search = search.length === 0 ? NAVIGATOR_PARAMETER : `${search}&${NAVIGATOR_PARAMETER}`;
  return url.toString();
}

/** The address of the deck that a navigator belongs to. */
export function getDeckUrl(): string {
  const url = new URL(location.href);
  url.searchParams.delete(NAVIGATOR_PARAMETER);
  return url.toString();
}
