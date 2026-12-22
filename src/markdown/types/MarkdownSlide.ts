/** A slide parsed from Markdown. It's only data, so that a build tool can parse it ahead of time. */
export interface MarkdownSlide {
  /** Where the slide starts in its file, counting from 1. */
  readonly line: number;
  readonly options: Readonly<Record<string, string>>;
  /** The first `#` heading, as Markdown. */
  readonly title: string | null;
  /** What's in each region of the slide's layout. Text that isn't in a named one is in `main`. */
  readonly regions: Readonly<Record<string, readonly MarkdownBlock[]>>;
  /** The notes for how the slide first looks, and then for each of its builds. */
  readonly notes: readonly (string | null)[];
}

export type MarkdownBlock =
  | MarkdownTextBlock
  | MarkdownImageBlock
  | MarkdownTableBlock
  | MarkdownCodeBlock
  | MarkdownEquationBlock;

/** Consecutive headings, paragraphs, lists and quotes, which are drawn as one text object. */
export interface MarkdownTextBlock {
  readonly type: "text";
  readonly source: string;
  /** How many paragraphs show as of each build that adds some, in order. */
  readonly steps: readonly { readonly build: number; readonly paragraphs: number }[];
}

export interface MarkdownImageBlock {
  readonly type: "image";
  /** The build that it appears in, or 0 if it's there from the start. */
  readonly build: number;
  readonly path: string;
  readonly description: string;
}

export interface MarkdownTableBlock {
  readonly type: "table";
  readonly build: number;
  readonly source: string;
}

/** Code, and what it changes to in later builds. */
export interface MarkdownCodeBlock {
  readonly type: "code";
  readonly versions: readonly [MarkdownCodeVersion, ...MarkdownCodeVersion[]];
}

export interface MarkdownCodeVersion {
  readonly build: number;
  readonly language: string;
  readonly code: string;
  /** Each line as runs of text with their colors, like `["def", "#f97583"]`, if it's highlighted. */
  readonly lines?: readonly (readonly (readonly [text: string, color: string])[])[];
}

/** An equation in LaTeX, and what it changes to in later builds. */
export interface MarkdownEquationBlock {
  readonly type: "equation";
  readonly versions: readonly [MarkdownEquationVersion, ...MarkdownEquationVersion[]];
}

export interface MarkdownEquationVersion {
  readonly build: number;
  readonly latex: string;
}
