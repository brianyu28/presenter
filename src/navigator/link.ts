import type { LiveSessionStatus } from "../live/client/LiveSession";
import type { ClientMessage, ServerMessage } from "../live/protocol/messages";
import { Presentation } from "../types/Presentation";
import type { SharedValue } from "../variables/VariableSession";
import { getDeckId } from "./deckId";

/**
 * The navigator is the deck's own page with this in its address, like `/?navigator`, so that it
 * can draw the deck's slides itself. Its value is the id of the deck that opened it, if any.
 */
export const NAVIGATOR_PARAMETER = "navigator";

/** Where the navigator's window was last, which its page saves for the deck to open it there. */
export const NAVIGATOR_BOUNDS_KEY = "presenter.navigator.bounds";

/** What a deck tells its navigators. */
export type DeckEvent =
  /** The deck is here: it just started, like after reloading, or a navigator is looking for one. */
  | { readonly kind: "ready" }
  /** The deck heard its navigator join; what's showing follows. */
  | { readonly kind: "welcome" }
  /** The deck's page is closing. */
  | { readonly kind: "closed" }
  /** What the deck would tell a phone remote: channels, responses, presence and reactions. */
  | { readonly kind: "server"; readonly message: ServerMessage }
  /** The deck's live talk, or `null` if it isn't live. */
  | { readonly kind: "session"; readonly session: LiveSessionStatus | null }
  /** The values that variables were set to by hand, on every slide. */
  | { readonly kind: "variables"; readonly values: readonly SharedValue[] };

/**
 * Messages from a deck to its navigators, over a `BroadcastChannel`. The same deck can be open in
 * several tabs, which share the channel, so `deck` says which one it's from.
 */
export type DeckMessage = { readonly deck: string } & DeckEvent;

/** What a navigator tells its deck. */
export type NavigatorRequest =
  | { readonly kind: "join" }
  /** What a phone remote would send the relay: commands, and reviews of responses. */
  | { readonly kind: "client"; readonly message: ClientMessage }
  | { readonly kind: "action"; readonly action: SessionAction }
  /** Sets a variable, by its place in the order that they're made. */
  | {
      readonly kind: "variable";
      readonly index: number;
      readonly value: unknown;
      readonly duration?: number | undefined;
    }
  | { readonly kind: "reset-variables" };

/** Messages from a navigator, to the deck with an id, or to any deck when it's looking for one. */
export type NavigatorMessage =
  ({ readonly deck: string } & NavigatorRequest) | { readonly deck: null; readonly kind: "find" };

/** Things only the presenter's own computer can do to a live talk. */
export type SessionAction =
  | { readonly type: "live"; readonly on: boolean }
  /** Goes live in the deck's window again, after another window replaced it. */
  | { readonly type: "take-over" }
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

/** The id of the deck that opened this navigator, or `null` if it was opened by its address. */
export function getOpenerDeckId(): string | null {
  return new URLSearchParams(location.search).get(NAVIGATOR_PARAMETER) || null;
}

/** The address of this deck's navigator, keeping the rest of the deck's address. */
export function getNavigatorUrl(): string {
  const url = new URL(location.href);
  url.hash = "";
  url.searchParams.set(NAVIGATOR_PARAMETER, getDeckId());
  return url.toString();
}

/** The address of the deck that a navigator belongs to. */
export function getDeckUrl(): string {
  const url = new URL(location.href);
  url.searchParams.delete(NAVIGATOR_PARAMETER);
  return url.toString();
}
