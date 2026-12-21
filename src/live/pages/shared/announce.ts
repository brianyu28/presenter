import { h } from "./dom";

let region: HTMLElement | null = null;

/** Has screen readers say something, like that an answer was sent or a question opened. */
export function announce(text: string): void {
  if (region === null) {
    region = h("div", { class: "visually-hidden announcer", role: "status" });
    document.body.append(region);
  }
  // Changed after the region is on the page and empty, or the same words twice wouldn't be read
  region.textContent = "";
  setTimeout(() => {
    region!.textContent = text;
  }, 50);
}
