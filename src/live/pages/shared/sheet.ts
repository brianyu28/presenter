import { Child, h, icon } from "./dom";

/** Opens a sheet that slides up from the bottom, with content that's given a way to close it. */
export function openSheet(title: string, content: (close: () => void) => Child): void {
  const previousFocus = document.activeElement as HTMLElement | null;
  const close = () => {
    backdrop.remove();
    document.removeEventListener("keydown", onKey);
    previousFocus?.focus?.();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      close();
    }
  };
  const sheet = h(
    "div",
    { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": title },
    h(
      "div",
      { class: "sheet-head" },
      h("h2", null, title),
      h(
        "button",
        { class: "icon-button", type: "button", "aria-label": "Close", onclick: close },
        icon("close"),
      ),
    ),
    content(close),
  );
  const backdrop = h(
    "div",
    {
      class: "sheet-backdrop",
      onclick: (event: MouseEvent) => {
        if (event.target === backdrop) {
          close();
        }
      },
    },
    sheet,
  );
  document.addEventListener("keydown", onKey);
  document.body.appendChild(backdrop);
  const focusable = sheet.querySelector<HTMLElement>("input, textarea, .sheet-focus");
  (focusable ?? sheet.querySelector<HTMLElement>("button"))?.focus();
}
