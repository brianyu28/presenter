import { lexer, type MarkedToken, type Token, type Tokens } from "marked";

import { decodeEntities } from "../../markdown/utils/decodeEntities";
import { removeIndentation } from "../../markdown/utils/removeIndentation";

/** How to write each part of some notes, given the parts inside it. */
export interface NotesFormat<T> {
  text(text: string): T;
  strong(children: T[]): T;
  emphasis(children: T[]): T;
  strikethrough(children: T[]): T;
  code(text: string): T;
  link(url: string, children: T[]): T;
  lineBreak(): T;
  paragraph(children: T[]): T;
  heading(children: T[]): T;
  quote(children: T[]): T;
  codeBlock(text: string): T;
  list(items: NotesListItem<T>[]): T;
  rule(): T;
}

export interface NotesListItem<T> {
  readonly children: T[];
  /** The number that it's written with, or `null` for one with a bullet. */
  readonly number: number | null;
}

/** Writes speaker notes, which can have Markdown, in a format like HTML elements. */
export function formatNotes<T>(notes: string, format: NotesFormat<T>): T[] {
  return getParts(lexer(removeIndentation(notes)));

  function getParts(tokens: readonly Token[]): T[] {
    return tokens.flatMap((token) => getPart(token as MarkedToken));
  }

  function getPart(token: MarkedToken): T[] {
    switch (token.type) {
      case "paragraph":
        return [format.paragraph(getParts(token.tokens))];
      case "heading":
        return [format.heading(getParts(token.tokens))];
      case "blockquote":
        return [format.quote(getParts(token.tokens))];
      case "code":
        // Text is indented to line up with the code around it more often than it's code itself
        return token.codeBlockStyle === "indented"
          ? getParts(lexer(removeIndentation(`\n${token.text}`)))
          : [format.codeBlock(token.text)];
      case "list":
        return [
          format.list(
            token.items.map(({ raw, tokens }) => ({
              children: getParts(tokens),
              // Markdown counts up from the first number, but a list can be of years, or count down
              number: token.ordered ? parseInt(raw.trimStart()) : null,
            })),
          ),
        ];
      case "checkbox":
        return [format.text(token.checked ? "✓ " : "☐ ")];
      case "table":
        return [token.header, ...token.rows].map((row) => format.paragraph(getRow(row)));
      case "hr":
        return [format.rule()];
      case "text":
        return token.tokens === undefined ? [getText(token.text)] : getParts(token.tokens);
      case "escape":
        return [format.text(token.text)];
      case "strong":
        return [format.strong(getParts(token.tokens))];
      case "em":
        return [format.emphasis(getParts(token.tokens))];
      case "del":
        return [format.strikethrough(getParts(token.tokens))];
      case "codespan":
        return [format.code(token.text)];
      case "link":
        // Other addresses can be empty, or run code, or open something on the device
        return /^(https?|mailto):/i.test(token.href)
          ? [format.link(token.href, getParts(token.tokens))]
          : getParts(token.tokens);
      case "br":
        return [format.lineBreak()];
      case "space":
        return [];
      default: {
        // Nothing in notes is left out, so the rest is shown as it's written, like HTML
        const isBlock = token.type === "def" || (token.type === "html" && token.block);
        return isBlock
          ? [format.paragraph([format.text(token.raw.trim())])]
          : [format.text(token.raw)];
      }
    }
  }

  function getRow(cells: readonly Tokens.TableCell[]): T[] {
    return cells.flatMap((cell, index) => [
      ...(index > 0 ? [format.text(" | ")] : []),
      ...getParts(cell.tokens),
    ]);
  }

  /** A newline within a paragraph is the same as a space. */
  function getText(text: string): T {
    return format.text(decodeEntities(text).replace(/\s*\n\s*/g, " "));
  }
}
