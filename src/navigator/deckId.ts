import { randomId } from "../live/pages/shared/randomId";

/** Where a deck's page keeps its id while it reloads. */
const DECK_ID_KEY = "presenter.navigator.deck";

let deckId: string | null = null;

/**
 * This page's id as a deck, which tells it apart from the same deck in another tab. Reloading keeps
 * the id, so that navigators find the deck again.
 */
export function getDeckId(): string {
  if (deckId === null) {
    deckId = takeStoredId() ?? randomId();
    window.addEventListener("pagehide", () => storeId(deckId!));
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) {
        takeStoredId();
      }
    });
  }
  return deckId;
}

/**
 * Reads the stored id and removes it. It's only stored while the page is away, since duplicating a
 * tab, or opening one from it, copies what's stored, and two decks would then have one id.
 */
function takeStoredId(): string | null {
  try {
    const id = sessionStorage.getItem(DECK_ID_KEY);
    sessionStorage.removeItem(DECK_ID_KEY);
    return id;
  } catch {
    return null;
  }
}

function storeId(id: string): void {
  try {
    sessionStorage.setItem(DECK_ID_KEY, id);
  } catch {
    // Navigators look for the deck again if its id changes
  }
}
