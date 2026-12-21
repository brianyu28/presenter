import { h } from "../../live/pages/shared/dom";

interface DividerHandlers {
  start?(): void;
  move(event: PointerEvent): void;
  /** Called when a drag ends, and after each arrow key. */
  end(): void;
  /** Moves the divider by a step: -1 for up or left, and 1 for down or right. */
  step(direction: -1 | 1): void;
}

/** A handle between two panes that resizes them when it's dragged, or with the arrow keys. */
export function createDivider(
  orientation: "horizontal" | "vertical",
  label: string,
  signal: AbortSignal,
  handlers: DividerHandlers,
): HTMLElement {
  const isVertical = orientation === "vertical";
  const element = h("div", {
    class: isVertical ? "nav-divider vertical" : "nav-divider",
    role: "separator",
    tabindex: "0",
    "aria-orientation": orientation,
    "aria-label": label,
  });

  element.addEventListener(
    "pointerdown",
    (event) => {
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      element.classList.add("dragging");
      handlers.start?.();
      const drag = new AbortController();
      const end = () => {
        drag.abort();
        element.classList.remove("dragging");
        handlers.end();
      };
      element.addEventListener("pointermove", handlers.move, { signal: drag.signal });
      element.addEventListener("pointerup", end, { signal: drag.signal });
      element.addEventListener("pointercancel", end, { signal: drag.signal });
    },
    { signal },
  );

  // The deck moves with arrow keys when they go up, so keep both from reaching it
  const keys = isVertical ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  const onKey = (event: KeyboardEvent) => {
    const index = keys.indexOf(event.key);
    if (index === -1) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "keydown") {
      handlers.step(index === 0 ? -1 : 1);
      handlers.end();
    }
  };
  element.addEventListener("keydown", onKey, { signal });
  element.addEventListener("keyup", onKey, { signal });
  return element;
}
