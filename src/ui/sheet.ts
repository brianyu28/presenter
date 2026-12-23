import { Child, h, icon } from "./dom";

/**
 * Opens a sheet that slides up from the bottom, with content that's given a way to close it. The
 * page behind it is inert until then, which keeps focus in the sheet.
 */
export function openSheet(title: string, content: (close: () => void) => Child): void {
  const previousFocus = document.activeElement as HTMLElement | null;
  const behind = Array.from(document.body.children).filter(
    (element) => !element.hasAttribute("inert") && !element.classList.contains("announcer"),
  );
  const close = () => {
    backdrop.remove();
    behind.forEach((element) => element.removeAttribute("inert"));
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
  behind.forEach((element) => element.setAttribute("inert", ""));
  const focusable = sheet.querySelector<HTMLElement>("input, textarea, .sheet-focus");
  (focusable ?? sheet.querySelector<HTMLElement>("button"))?.focus();
}
