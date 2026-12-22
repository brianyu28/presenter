import { lexer, type MarkedToken, type Token, type Tokens } from "marked";

import { parseMarkdown } from "./parseMarkdown";
import { MarkdownSlideSource, splitMarkdownSlides } from "./splitMarkdownSlides";
import {
  MarkdownBlock,
  MarkdownCodeBlock,
  MarkdownEquationBlock,
  MarkdownSlide,
  MarkdownTextBlock,
} from "./types/MarkdownSlide";

/** Something that happens partway through some text, like a new build. */
interface Mark {
  readonly offset: number;
  readonly apply: () => void;
}

/** A text block that's still being added to. */
interface TextRun extends MarkdownTextBlock {
  source: string;
  readonly steps: { readonly build: number; readonly paragraphs: number }[];
}

type VersionedBlock = MarkdownCodeBlock | MarkdownEquationBlock;

/** Parses a Markdown file into slides. `file` is its name, for errors. */
export function parseMarkdownSlides(source: string, file: string): MarkdownSlide[] {
  return splitMarkdownSlides(source).map((slide) => parseSlide(slide, file));
}

function parseSlide({ line, options, pieces }: MarkdownSlideSource, file: string): MarkdownSlide {
  const regions: Record<string, MarkdownBlock[]> = { main: [] };
  let blocks = regions["main"]!;
  let title: string | null = null;

  /** The notes of each build so far, starting with how the slide first looks. */
  const notes: string[][] = [[]];
  let isBuildEmpty = false;
  /** The line of a `change` that's still waiting for what it changes to. */
  let changeLine: number | null = null;

  /** Text since the last region or equation, with its comments taken out. */
  let text = "";
  const marks: Mark[] = [];
  let isAfterComment = false;

  for (const piece of pieces) {
    if (piece.type === "text") {
      addText(piece.text);
    } else if (piece.type === "comment") {
      const comment = piece.text.trim();
      marks.push({
        offset: text.trimEnd().length,
        apply: () => applyComment(comment, piece.line),
      });
      isAfterComment ||= /(^|\n)[ \t]*$/.test(text);
    } else {
      parseText();
      if (piece.type === "region") {
        blocks = regions[piece.text] ??= [];
      } else {
        addVersion("equation", { latex: piece.text });
      }
    }
  }
  parseText();

  if (changeLine !== null) {
    throw new Error(`${file}:${changeLine}: \`change\` needs code or an equation after it.`);
  }
  return {
    line,
    options,
    title,
    regions,
    notes: notes.map((parts) => (parts.length === 0 ? null : parts.join("\n\n"))),
  };

  /** Adds text, closing the gap that's left by a comment on lines of its own. */
  function addText(added: string): void {
    if (!isAfterComment || !/^[ \t]*(\n|$)/.test(added)) {
      text += added;
      isAfterComment = false;
      return;
    }
    const next = added.replace(/^\s*\n/, "");
    if (next.trim() !== "") {
      const previous = text.trimEnd();
      text = previous + (isSameList(previous, next) ? "\n" : "\n\n") + next;
      isAfterComment = false;
    }
  }

  function applyComment(comment: string, commentLine: number): void {
    if (comment === "pause" || comment === "change") {
      startBuild();
      changeLine = comment === "change" ? commentLine : changeLine;
    } else if (comment !== "") {
      notes.at(-1)!.push(comment.replace(/\n[ \t]+/g, "\n"));
      isBuildEmpty = false;
    }
  }

  function startBuild(): void {
    if (!isBuildEmpty) {
      notes.push([]);
      isBuildEmpty = true;
    }
  }

  function getBuild(): number {
    isBuildEmpty = false;
    return notes.length - 1;
  }

  /** Turns the text so far into blocks, going through its comments in order along the way. */
  function parseText(): void {
    const tokens = lexer(text) as MarkedToken[];
    if (options["builds"] === "items") {
      marks.push(...getItemOffsets(tokens).map((offset) => ({ offset, apply: startBuild })));
      marks.sort((a, b) => a.offset - b.offset);
    }
    const applyMarksBefore = (end: number, prepare: (offset: number) => void = () => {}) => {
      while (marks[0] !== undefined && marks[0].offset < end) {
        prepare(marks[0].offset);
        marks.shift()!.apply();
      }
    };

    let run: TextRun = { type: "text", source: "", steps: [] };
    let start = 0;
    for (const token of tokens) {
      applyMarksBefore(start + 1);
      if (title === null && options["layout"] !== "blank" && isTitle(token)) {
        title = token.text;
      } else if (addBlock(token)) {
        run = { type: "text", source: "", steps: [] };
      } else if (token.type === "space") {
        run.source += run.source === "" ? "" : token.raw;
      } else {
        const tokenStart = start;
        applyMarksBefore(start + token.raw.trimEnd().length, (offset) =>
          addStep(run, token.raw.slice(0, offset - tokenStart)),
        );
        addStep(run, token.raw);
        run.source += token.raw;
      }
      start += token.raw.length;
    }
    applyMarksBefore(Infinity);
    text = "";
    isAfterComment = false;
  }

  /** Shows a run of text in the current build, as far as the end of `added`. */
  function addStep(run: TextRun, added: string): void {
    const paragraphs = parseMarkdown(run.source + added).length;
    const last = run.steps.at(-1);
    if (paragraphs <= (last?.paragraphs ?? 0)) {
      return;
    }
    if (last === undefined) {
      blocks.push(run);
    }
    const build = getBuild();
    if (last?.build === build) {
      run.steps.pop();
    }
    run.steps.push({ build, paragraphs });
  }

  /** Adds a block that isn't text. Returns whether the token was one. */
  function addBlock(token: MarkedToken): boolean {
    if (token.type === "table") {
      blocks.push({ type: "table", build: getBuild(), source: token.raw });
      return true;
    }
    // Code without a language is text, like a diagram, unless other code is changing into it
    if (token.type === "code" && (token.lang || changeLine !== null)) {
      const [language = ""] = (token.lang ?? "").split(/[\s{]/);
      addVersion("code", {
        language: language.toLowerCase(),
        code: token.text.replace(/\t/g, "    "),
      });
      return true;
    }
    if (token.type === "paragraph" && token.tokens.every(isImageOrSpace)) {
      const images = token.tokens.filter((child) => child.type === "image") as Tokens.Image[];
      for (const { href, text: description } of images) {
        blocks.push({ type: "image", build: getBuild(), path: href, description });
      }
      return true;
    }
    return false;
  }

  /** Adds code or an equation, which is a new version of an earlier one after a `change`. */
  function addVersion<T extends VersionedBlock>(
    type: T["type"],
    version: Omit<T["versions"][number], "build">,
  ): void {
    const added = { ...version, build: getBuild() };
    if (changeLine === null) {
      blocks.push({ type, versions: [added] } as unknown as T);
      return;
    }
    const previous = [...blocks].reverse().find((block) => block.type === type);
    if (previous === undefined) {
      const needed = type === "code" ? "code with a language" : "an equation";
      throw new Error(`${file}:${changeLine}: \`change\` needs ${needed} before it to change.`);
    }
    ((previous as VersionedBlock).versions as unknown as object[]).push(added);
    changeLine = null;
  }
}

function isTitle(token: MarkedToken): token is Tokens.Heading {
  return token.type === "heading" && token.depth === 1;
}

function isImageOrSpace(token: Token): boolean {
  return token.type === "image" || token.type === "br" || token.raw.trim() === "";
}

/** Returns where each item of each list starts. Items within others aren't included. */
function getItemOffsets(tokens: readonly MarkedToken[]): number[] {
  let offset = 0;
  return tokens.flatMap((token) => {
    let itemOffset = offset;
    offset += token.raw.length;
    return token.type !== "list"
      ? []
      : token.items.map((item) => {
          const start = itemOffset;
          itemOffset += item.raw.length;
          return start;
        });
  });
}

/** Whether text that was split by a comment continues the list that the text before it ends with. */
function isSameList(before: string, after: string): boolean {
  const last = /(?:^|\n)[ \t]*([-*+]|\d+[.)])[ \t][^\n]*(?:\n[ \t][^\n]*)*$/.exec(before)?.[1];
  const next = /^([ \t]*)([-*+]|\d+[.)])[ \t]/.exec(after);
  const getKind = (marker: string) => marker.replace(/\d+/, "1");
  // An indented item can be in a list of another kind that's within the last item
  return (
    last !== undefined && next !== null && (next[1] !== "" || getKind(last) === getKind(next[2]!))
  );
}
