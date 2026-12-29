import { formatNotes, NotesFormat } from "../../../utils/notes/formatNotes";
import { toTypstString } from "./toTypstString";

// Text goes in as strings, so that nothing in it counts as Typst markup
const TYPST_FORMAT: NotesFormat<string> = {
  text: (text) => `#${toTypstString(text)}`,
  strong: (children) => `#strong${getContent(children)}`,
  emphasis: (children) => `#emph${getContent(children)}`,
  strikethrough: (children) => `#strike${getContent(children)}`,
  code: (text) => `#raw(${toTypstString(text)})`,
  link: (url, children) => `#link(${toTypstString(url)})${getContent(children)}`,
  lineBreak: () => "#linebreak()",
  paragraph: (children) => `#par${getContent(children)}`,
  heading: (children) => `#par[#strong${getContent(children)}]`,
  quote: (children) => `#quote(block: true)${getContent(children)}`,
  codeBlock: (text) => `#raw(${toTypstString(text)}, block: true)`,
  list: (items) => {
    const contents = items.map(({ children, number }) =>
      number === null ? getContent(children) : `enum.item(${number})${getContent(children)}`,
    );
    const isNumbered = items.some(({ number }) => number !== null);
    return `#${isNumbered ? "enum" : "list"}(${contents.join(", ")})`;
  },
  rule: () => "#line(length: 100%, stroke: 0.5pt)",
};

/** Returns speaker notes as Typst content. */
export function getTypstNotes(notes: string): string {
  return getContent(formatNotes(notes, TYPST_FORMAT));
}

function getContent(children: readonly string[]): string {
  return `[${children.join("")}]`;
}
