import { h } from "../../live/pages/shared/dom";

export interface Notes {
  readonly element: HTMLElement;
  /** Shows a build's notes, or that it has none. */
  set(notes: string | null): void;
}

/** The speaker notes for the current build. */
export function createNotes(): Notes {
  const text = h("div", { class: "notes-text" });
  const element = h(
    "section",
    { class: "card notes" },
    h("h2", { class: "eyebrow" }, "Notes"),
    text,
  );
  let shown: string | null | undefined;
  return {
    element,
    set: (notes) => {
      if (notes === shown) {
        return;
      }
      shown = notes;
      const isEmpty = notes === null || notes.trim() === "";
      text.classList.toggle("none", isEmpty);
      text.textContent = isEmpty ? "No notes for this slide." : notes;
    },
  };
}
