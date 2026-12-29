import { append, h } from "../ui/dom";
import { formatNotes, NotesFormat } from "../utils/notes/formatNotes";

export interface Notes {
  readonly element: HTMLElement;
  /** Shows a build's notes, or that it has none. */
  set(notes: string | null): void;
}

const NOTES_FORMAT: NotesFormat<Node> = {
  text: (text) => document.createTextNode(text),
  strong: (children) => h("strong", null, children),
  emphasis: (children) => h("em", null, children),
  strikethrough: (children) => h("s", null, children),
  code: (text) => h("code", null, text),
  link: (url, children) =>
    h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, children),
  lineBreak: () => h("br"),
  paragraph: (children) => h("p", null, children),
  heading: (children) => h("h3", null, children),
  quote: (children) => h("blockquote", null, children),
  codeBlock: (text) => h("pre", null, text),
  list: (items) =>
    h(
      items.some(({ number }) => number !== null) ? "ol" : "ul",
      null,
      items.map(({ children, number }) => h("li", { value: number }, children)),
    ),
  rule: () => h("hr"),
};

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
      text.replaceChildren();
      append(text, isEmpty ? ["No notes for this slide."] : formatNotes(notes, NOTES_FORMAT));
    },
  };
}
