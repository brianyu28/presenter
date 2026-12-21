import { h } from "../../live/pages/shared/dom";

/** The time of day, kept current. */
export function createClock(): { readonly element: HTMLElement; destroy(): void } {
  const element = h("span", { class: "clock" });
  const tick = () => {
    element.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  };
  tick();
  const interval = setInterval(tick, 5000);
  return { element, destroy: () => clearInterval(interval) };
}
