import { createElement } from "../dom";

/** Fills a menu once what goes in it has loaded, showing that it's loading until then. */
export function createLoadingContents(
  load: (container: HTMLElement) => Promise<void>,
): HTMLElement {
  const container = createElement("div", { className: "deck-menu" }, [
    createElement("p", { className: "menu-loading" }, ["Loading…"]),
  ]);
  load(container).catch((error: unknown) => {
    container.replaceChildren(
      createElement("p", { className: "menu-error" }, [
        error instanceof Error ? error.message : String(error),
      ]),
    );
  });
  return container;
}

// Theme
