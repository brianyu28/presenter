/** Something in a slide's Markdown that's found before the rest is parsed. */
export interface MarkdownPiece {
  /** `region` is the name of the region that starts, and `equation` is LaTeX as it was written. */
  readonly type: "text" | "comment" | "equation" | "region";
  readonly text: string;
  readonly line: number;
}

/** One slide's Markdown, before it's parsed. */
export interface MarkdownSlideSource {
  /** Where the slide starts in its file, counting from 1. */
  readonly line: number;
  /** The `key: value` lines at the start of the slide. */
  readonly options: Readonly<Record<string, string>>;
  readonly pieces: readonly MarkdownPiece[];
}

/**
 * What splits up a file. Code is matched too, and comes first, so that nothing inside it counts. A
 * Markdown parser can't find these, since it reads options followed by `---` as a heading.
 */
const SEPARATORS = new RegExp(
  [
    // Fenced code, up to the end of the file if it isn't closed, or code within a line
    /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})[^\n`]*(?:\n[\s\S]*?(?:^[ \t>]*\1[`~]*[ \t]*$|(?![\s\S]))|$)|(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n|\n---)[\s\S])*?(?<!`)\2(?!`)/,
    /<!--([\s\S]*?)-->/,
    // An equation, which has to end on the slide that it starts on
    /^[ \t]*\$\$((?:(?!\$\$|^---[ \t]*$)[\s\S])+)\$\$[ \t]*$/,
    /^::([\w-]+)::[ \t]*$/,
    // A new slide, with its options and any comments, if they're right after it. Prettier adds a
    // blank line first.
    /^---[ \t]*$(?:\n\n?((?:[\w-]+:(?!\/\/).*\n(?:#.*\n)*)+)---[ \t]*$)?/,
  ]
    .map(({ source }) => source)
    .join("|"),
  "gm",
);

/** Splits a Markdown file into slides, and takes out what isn't Markdown, like comments. */
export function splitMarkdownSlides(source: string): MarkdownSlideSource[] {
  const text = source
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    // Comments before a slide's first option look like headings, except at the start of a file
    .replace(
      /^(---[ \t]*\n)((?:#.*\n)+)([\w-]+:(?!\/\/).*\n)(?=(?:(?:[\w-]+:(?!\/\/).*|#.*)\n)*---[ \t]*(?:\n|$))/,
      "$1$3$2",
    );
  let pieces: MarkdownPiece[] = [];
  const slides: MarkdownSlideSource[] = [{ line: 1, options: {}, pieces }];
  let end = 0;
  let line = 1;

  const addTextUntil = (index: number) => {
    const skipped = text.slice(end, index);
    if (skipped !== "") {
      pieces.push({ type: "text", text: skipped, line });
    }
    line += countNewlines(skipped);
    end = index;
  };

  for (const match of text.matchAll(SEPARATORS)) {
    const [matched, fence, codeSpan, comment, equation, region, options] = match;
    if (fence !== undefined || codeSpan !== undefined) {
      continue;
    }
    addTextUntil(match.index);
    if (comment !== undefined) {
      pieces.push({ type: "comment", text: comment, line });
    } else if (equation !== undefined) {
      pieces.push({ type: "equation", text: equation.trim(), line });
    } else if (region !== undefined) {
      pieces.push({ type: "region", text: region, line });
    } else {
      pieces = [];
      slides.push({ line, options: parseOptions(options ?? ""), pieces });
    }
    line += countNewlines(matched);
    end = match.index + matched.length;
  }
  addTextUntil(text.length);

  // A file can start with options, which have nothing before them to be a slide
  const isFirstEmpty = slides[0]!.pieces.every(
    ({ text, type }) => type === "comment" || text.trim() === "",
  );
  return isFirstEmpty ? slides.slice(1) : slides;
}

function parseOptions(source: string): Record<string, string> {
  const entries = source
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const colon = line.indexOf(":");
      const value = line.slice(colon + 1).trim();
      return [line.slice(0, colon), value.replace(/^(["'])(.*)\1$/, "$2")];
    });
  return Object.fromEntries(entries);
}

function countNewlines(text: string): number {
  return text.split("\n").length - 1;
}
