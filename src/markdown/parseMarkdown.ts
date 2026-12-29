import { Lexer, lexer, type MarkedToken, type Token, type Tokens } from "marked";

import { Link } from "../types/Link";
import { TextParagraph } from "../types/TextParagraph";
import { DEFAULT_TEXT_STYLE, TextStyle } from "../types/TextStyle";
import { TextUnit } from "../types/TextUnit";
import { warnOnce } from "../utils/core/warnOnce";
import {
  getMarkdownTheme,
  MarkdownTextStyle,
  MarkdownTheme,
  PartialMarkdownTheme,
} from "./types/MarkdownTheme";
import { decodeEntities } from "./utils/decodeEntities";
import { removeIndentation } from "./utils/removeIndentation";

export interface ParseMarkdownProps {
  /** Font size of the text object that the content is for, which other sizes are relative to. */
  readonly fontSize?: number | undefined;
  /** Whether it's all one line, like a title, so that one like "1. Sorting" isn't a list. */
  readonly isInline?: boolean | undefined;
  readonly theme?: PartialMarkdownTheme | undefined;
}

/** Where a block of Markdown is, and the styles of the blocks around it. */
interface BlockContext {
  readonly indent: number;
  readonly listLevel: number;
  readonly style: Partial<TextStyle>;
}

/** Everything about a piece of text besides what it says */
type UnitProps = Partial<Omit<TextUnit, "text">>;

/** Widest that a digit usually is, as a multiple of the font size. */
const DIGIT_WIDTH = 0.6;

/** Converts Markdown to text content, e.g. to change the text of an existing text object. */
export function parseMarkdown(source: string, props: ParseMarkdownProps = {}): TextParagraph[] {
  const { fontSize = DEFAULT_TEXT_STYLE.fontSize, isInline = false, theme: partialTheme } = props;
  const theme = getMarkdownTheme(partialTheme);
  if (isInline) {
    return [TextParagraph(getInlineUnits(Lexer.lexInline(source), {}))];
  }

  return getBlocks(lexer(removeIndentation(source)), {
    indent: 0,
    listLevel: 0,
    style: {},
  });

  function getBlocks(tokens: readonly Token[], context: BlockContext): TextParagraph[] {
    return tokens.flatMap((token) => getBlock(token as MarkedToken, context));
  }

  function getBlock(token: MarkedToken, context: BlockContext): TextParagraph[] {
    switch (token.type) {
      case "heading": {
        const element = `h${token.depth}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
        return [getParagraph(getInlineUnits, token.tokens, theme[element], context)];
      }
      case "paragraph":
        return [getParagraph(getInlineUnits, token.tokens, theme.paragraph, context)];
      // Items in a list without blank lines between them have text instead of paragraphs
      case "text":
        return [getParagraph(getInlineUnits, token.tokens ?? [token], { spaceBefore: 0 }, context)];
      case "code":
        return [getParagraph(getCodeUnits, token.text, theme.codeBlock, context)];
      case "blockquote": {
        const { indent = 0, ...style } = theme.quote;
        return getBlocks(token.tokens, {
          ...context,
          indent: context.indent + indent * fontSize,
          style: getStyle(context.style, style),
        });
      }
      case "list":
        return getList(token, context);
      case "table":
        warnAboutUnsupported("tables");
        return [token.header, ...token.rows].map((row) =>
          getParagraph(getRowUnits, row, theme.paragraph, context),
        );
      case "html":
        warnAboutUnsupported("HTML");
        return [getParagraph(getPlainUnits, token.text.trim(), theme.paragraph, context)];
      case "hr":
        warnAboutUnsupported("horizontal rules");
        return [];
      default:
        // Other tokens, like blank lines and link definitions, aren't visible
        return [];
    }
  }

  function getParagraph<T>(
    getUnits: (content: T, style: Partial<TextStyle>) => TextUnit[],
    content: T,
    { spaceBefore = 0, ...style }: MarkdownTheme["paragraph"],
    context: BlockContext,
  ): TextParagraph {
    return TextParagraph(getUnits(content, getStyle(context.style, style)), {
      indent: context.indent,
      spaceBefore: spaceBefore * fontSize,
    });
  }

  function getList(list: Tokens.List, context: BlockContext): TextParagraph[] {
    const { bullets = [], indent = 0, spaceBefore = 0, ...listStyle } = theme.list;
    const style = getStyle(context.style, listStyle);
    const firstNumber = list.start === "" ? 1 : list.start;
    const digitCount = list.ordered ? String(firstNumber + list.items.length - 1).length : 0;
    const itemIndent = Math.max(indent, digitCount > 1 ? (digitCount + 1) * DIGIT_WIDTH : 0);

    return list.items.flatMap((item, index) => {
      const markerText = list.ordered
        ? `${firstNumber + index}.`
        : (bullets[Math.min(context.listLevel, bullets.length - 1)] ?? "");
      // Other checked boxes are drawn as emoji, which ignore the text color
      const checkboxText = item.checked === true ? "✓" : "☐";
      const marker = TextUnit(item.task ? checkboxText : markerText, getStyle(style, theme.marker));

      const blocks = getBlocks(item.tokens, {
        indent: context.indent + itemIndent * fontSize,
        listLevel: context.listLevel + 1,
        style,
      });
      const [firstBlock = TextParagraph(""), ...otherBlocks] = blocks;

      // A list is as far from the text above it as a paragraph is, unless it's within another list
      const isListStart = index === 0 && context.listLevel === 0;
      const itemSpace = isListStart ? (theme.paragraph.spaceBefore ?? 0) : spaceBefore;
      return [
        {
          ...firstBlock,
          indent: context.indent + itemIndent * fontSize,
          marker: marker.text === "" ? null : marker,
          markerIndent: context.indent,
          spaceBefore: Math.max(firstBlock.spaceBefore, itemSpace * fontSize),
        },
        ...otherBlocks,
      ];
    });
  }

  function getRowUnits(cells: readonly Tokens.TableCell[], style: UnitProps): TextUnit[] {
    return cells.flatMap((cell, index) => [
      ...(index > 0 ? [TextUnit(" | ", style)] : []),
      ...getInlineUnits(cell.tokens, style),
    ]);
  }

  function getInlineUnits(tokens: readonly Token[], style: UnitProps): TextUnit[] {
    return tokens.flatMap((token) => getInline(token as MarkedToken, style));
  }

  function getInline(token: MarkedToken, style: UnitProps): TextUnit[] {
    switch (token.type) {
      case "text":
        return token.tokens !== undefined
          ? getInlineUnits(token.tokens, style)
          : // A newline within a paragraph is the same as a space
            [TextUnit(decodeEntities(token.text).replace(/\s*\n\s*/g, " "), style)];
      case "strong":
        return getInlineUnits(token.tokens, getStyle(style, theme.strong));
      case "em":
        return getInlineUnits(token.tokens, getStyle(style, theme.emphasis));
      case "link":
        return getInlineUnits(token.tokens, {
          ...getStyle(style, theme.link),
          link: getLink(token.href),
        });
      case "codespan":
        return [TextUnit(token.text.replace(/\n/g, " "), getStyle(style, theme.code))];
      case "br":
        return [TextUnit("\n", style)];
      case "escape":
        return [TextUnit(token.text, style)];
      case "del":
        return getInlineUnits(token.tokens, getStyle(style, theme.strikethrough));
      case "image":
        warnAboutUnsupported("images");
        return [TextUnit(decodeEntities(token.text), style)];
      case "html":
        if (/^<br\s*\/?>$/i.test(token.text)) {
          return [TextUnit("\n", style)];
        }
        warnAboutUnsupported("HTML");
        return getPlainUnits(token.text, style);
      default:
        // Checkboxes are shown as the marker of a list item
        return [];
    }
  }

  /** Returns a style with another applied on top of it. */
  function getStyle(style: UnitProps, { scale = 1, ...newStyle }: MarkdownTextStyle): UnitProps {
    const combinedStyle = { ...style, ...newStyle };
    return scale === 1
      ? combinedStyle
      : { ...combinedStyle, fontSize: (combinedStyle.fontSize ?? fontSize) * scale };
  }
}

/** Returns where a link goes. Ones like `#key-results` go to the slide with that title. */
function getLink(address: string): Link {
  if (!address.startsWith("#")) {
    return address;
  }
  try {
    return { slide: decodeURIComponent(address.slice(1)) };
  } catch {
    // A title can have a percent sign that doesn't stand for anything
    return { slide: address.slice(1) };
  }
}

function getPlainUnits(text: string, style: UnitProps): TextUnit[] {
  return [TextUnit(text, style)];
}

function getCodeUnits(text: string, style: UnitProps): TextUnit[] {
  // Canvases draw a tab as a single space
  return getPlainUnits(text.replace(/\t/g, "  "), style);
}

function warnAboutUnsupported(feature: string): void {
  warnOnce(`Markdown doesn't support ${feature}, so only text is shown.`);
}
