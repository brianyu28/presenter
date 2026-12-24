import { DeckHost } from "../../controller/DeckHost";
import { Presentation } from "../../types/Presentation";
import type { VariableSession } from "../../variables/VariableSession";
import { NavigatorBridge } from "../NavigatorBridge";
import { DeckLink } from "./DeckLink";

/** Channels that deliver to each other in order, soon after each message, like a browser's. */
class FakeChannel extends EventTarget {
  static open = new Set<FakeChannel>();

  constructor(readonly name: string) {
    super();
    FakeChannel.open.add(this);
  }

  postMessage(data: unknown): void {
    const copy = structuredClone(data);
    setTimeout(() => {
      for (const channel of FakeChannel.open) {
        if (channel !== this && channel.name === this.name) {
          channel.dispatchEvent(new MessageEvent("message", { data: copy }));
        }
      }
    }, 1);
  }

  close(): void {
    FakeChannel.open.delete(this);
  }
}

function openDeck(id: string) {
  let slide = 0;
  const bridge = new NavigatorBridge(
    {
      presentation: Presentation({ title: "Deck", slides: [] }),
      position: () => ({ slide, build: 0 }),
      next: () => null,
      inputsAt: () => [],
      variables: {
        share: () => [],
        subscribe: () => () => {},
      } as Partial<VariableSession> as VariableSession,
      goNext: () => {
        slide++;
        bridge.update();
      },
    } as Partial<DeckHost> as DeckHost,
    id,
  );
  return {
    close: () => bridge.close(),
    get slide() {
      return slide;
    },
  };
}

function openNavigator(opener: string | null) {
  const { name } = Array.from(FakeChannel.open)[0] ?? { name: "" };
  let isOpen = false;
  const link = new DeckLink(new FakeChannel(name) as unknown as BroadcastChannel, opener, {
    onOpen: () => (isOpen = true),
    onClosed: () => (isOpen = false),
    onMessage: () => {},
  });
  return {
    get isOpen() {
      return isOpen;
    },
    next: () => {
      link.send({
        kind: "client",
        message: { type: "publish", channel: "command", to: "presenter", data: { action: "next" } },
      });
      jest.advanceTimersByTime(10);
    },
  };
}

describe("DeckLink", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    FakeChannel.open.clear();
    Object.assign(globalThis, {
      BroadcastChannel: FakeChannel,
      structuredClone: (data: unknown) => JSON.parse(JSON.stringify(data)),
    });
  });
  afterEach(() => jest.useRealTimers());

  it("controls only the deck that opened it", () => {
    const [first, second] = [openDeck("a"), openDeck("b")];
    const navigator = openNavigator("b");
    jest.advanceTimersByTime(10);
    navigator.next();
    expect([first.slide, second.slide]).toEqual([0, 1]);
    first.close();
    jest.advanceTimersByTime(10_000);
    expect(navigator.isOpen).toBe(true);
  });

  it("follows one deck when opened by its address", () => {
    const decks = [openDeck("a"), openDeck("b")];
    const navigator = openNavigator(null);
    jest.advanceTimersByTime(10);
    navigator.next();
    navigator.next();
    expect(decks.map((deck) => deck.slide).sort()).toEqual([0, 2]);
  });

  it("stays with a deck that reloads", () => {
    const [first, second] = [openDeck("a"), openDeck("b")];
    const navigator = openNavigator("a");
    jest.advanceTimersByTime(10);
    first.close();
    jest.advanceTimersByTime(3000);
    expect(navigator.isOpen).toBe(false);
    const reloaded = openDeck("a");
    jest.advanceTimersByTime(10);
    navigator.next();
    expect([reloaded.slide, second.slide]).toEqual([1, 0]);
  });

  it("follows another open deck when its own closes, until that's back", () => {
    const [first, second] = [openDeck("a"), openDeck("b")];
    const navigator = openNavigator("a");
    jest.advanceTimersByTime(10);
    first.close();
    jest.advanceTimersByTime(10_000);
    navigator.next();
    expect([navigator.isOpen, second.slide]).toEqual([true, 1]);
    const reopened = openDeck("a");
    jest.advanceTimersByTime(10);
    navigator.next();
    expect([reopened.slide, second.slide]).toEqual([1, 1]);
  });

  it("finds a deck that replaces one that quit without closing", () => {
    openDeck("a");
    const navigator = openNavigator("a");
    jest.advanceTimersByTime(10);
    Array.from(FakeChannel.open)[0]!.close();
    const replacement = openDeck("c");
    jest.advanceTimersByTime(10_000);
    navigator.next();
    expect([navigator.isOpen, replacement.slide]).toEqual([true, 1]);
  });
});

describe("getDeckId", () => {
  /** Loads the deck's page in a tab, whose storage is the test's. */
  const loadPage = async (): Promise<string> => {
    jest.resetModules();
    const { getDeckId } = await import("../deckId");
    return getDeckId();
  };

  it("keeps a tab's id when it reloads, but not for a copy of the tab", async () => {
    const id = await loadPage();
    // A copy of the tab starts with what the tab has stored
    const copied = { ...sessionStorage };
    window.dispatchEvent(new Event("pagehide"));
    expect(await loadPage()).toBe(id);

    sessionStorage.clear();
    Object.assign(sessionStorage, copied);
    expect(await loadPage()).not.toBe(id);
  });
});
