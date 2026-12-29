import { formatNotes, NotesFormat } from "../../../utils/notes/formatNotes";

const join = (children: readonly string[]) => children.join("");
const block = (text: string) => `${text.trim()}\n\n`;

const PLAIN_FORMAT: NotesFormat<string> = {
  text: (text) => text,
  strong: join,
  emphasis: join,
  strikethrough: join,
  code: (text) => text,
  link: (url, children) => {
    const text = join(children);
    // An address that's written as it is, like `www.example.com`, doesn't need to be there twice
    const isAddress = url.replace(/^(https?:\/\/|mailto:)/i, "") === text || url === text;
    return isAddress ? text : `${text} (${url})`;
  },
  lineBreak: () => "\n",
  paragraph: (children) => block(join(children)),
  heading: (children) => block(join(children)),
  quote: (children) => block(join(children)),
  codeBlock: block,
  list: (items) => {
    const lines = items.map(({ children, number }) => {
      const marker = number === null ? "•" : `${number}.`;
      return `${marker} ${join(children).trim().replace(/\n+/g, "\n   ")}`;
    });
    // Within a list, another one starts on a line of its own
    return `\n${lines.join("\n")}\n\n`;
  },
  rule: () => "",
};

/** Returns speaker notes without Markdown's symbols, since PowerPoint's notes are plain text. */
export function getPlainNotes(notes: string): string {
  return join(formatNotes(notes, PLAIN_FORMAT))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
