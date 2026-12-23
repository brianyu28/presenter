import { Text } from "../objects/Text";
import { Slide } from "../types/Slide";
import { getAnimationParts } from "../utils/animate/getAnimationParts";
import { createMarkdownSlides } from "./createMarkdownSlides";
import { parseMarkdownSlides } from "./parseMarkdownSlides";
import { defineSlideTheme } from "./types/SlideTheme";

/** Returns the values that each build animates a property to. */
function getBuilds({ animations }: Slide, key: string): unknown[][] {
  return animations.map((build) =>
    getAnimationParts(build).flatMap((animation) => {
      const props = "props" in animation ? (animation.props as Record<string, unknown>) : {};
      return key in props ? [props[key]] : [];
    }),
  );
}

/** Returns the notes of each build, which are on its first animation. */
function getNotes({ animations }: Slide): (string | null | undefined)[] {
  return animations.map((build) => getAnimationParts(build)[0]!.notes);
}

test("splits a file into slides with options", () => {
  const source = [
    ...["---", "layout: section", "---", "# One", "---", "# Two", "```yaml", "---", "a: b"],
    ...["---", "<!-- pause -->", "```", "", "---", "", "export: end", "---", "", "Three"],
  ];
  for (const newline of ["\n", "\r\n"]) {
    const slides = parseMarkdownSlides(source.join(newline), "slides.md");
    expect(slides.map(({ line, options, title }) => ({ line, options, title }))).toEqual([
      { line: 1, options: { layout: "section" }, title: "One" },
      { line: 5, options: {}, title: "Two" },
      { line: 14, options: { export: "end" }, title: null },
    ]);
    expect(slides[1]!.regions["main"]).toMatchObject([
      { versions: [{ language: "yaml", code: "---\na: b\n---\n<!-- pause -->" }] },
    ]);
    expect(slides[1]!.notes).toHaveLength(1);
  }
});

test("only reads equations within a slide", () => {
  const source = "$$x$$ is text\n\n$$5 each\n\n---\n\n$$\ny\n$$\n\n---\n\nfor 2$$";
  const slides = parseMarkdownSlides(source, "slides.md");
  expect(slides.map(({ regions }) => regions["main"]!.map(({ type }) => type))).toEqual([
    ["text"],
    ["equation"],
    ["text"],
  ]);
});

test("turns pauses into builds with their own notes", () => {
  const [slide] = createMarkdownSlides(`# Title
Shown

<!-- First note -->
<!-- pause -->

- One
- Two

<!-- Second note -->
<!--
  Another
-->

<!-- pause -->

| A |
| --- |
| 1 |
`);
  expect(slide!.title).toBe("Title");
  expect(slide!.notes).toBe("First note");
  expect(getNotes(slide!)).toEqual(["Second note\n\nAnother", null]);
  expect(getBuilds(slide!, "paragraphs")).toEqual([[3], []]);
  expect(getBuilds(slide!, "opacity")).toEqual([[], [1]]);
});

test("builds a list one item at a time, along with what's in each item", () => {
  const [slide] = createMarkdownSlides(`---
builds: items
---

Before

- One
    - Nested
- Two <!-- About two -->
- Three
`);
  expect(getBuilds(slide!, "paragraphs")).toEqual([[3], [4], [5]]);
  expect(getNotes(slide!)).toEqual([null, "About two", null]);
});

test("uses layouts from a theme, with their options", () => {
  const theme = defineSlideTheme({
    layouts: {
      quote: ({ options, regions }) => ({
        objects: [regions.main({ width: 3000 }), Text(options["author"] ?? ""), null],
      }),
    },
  });
  const quote = "---\nlayout: quote\nauthor: Someone\n---\n> Words";
  const [slide] = createMarkdownSlides(quote, { file: "slides.md", theme });
  expect(slide!.objects).toContainEqual(expect.objectContaining({ text: "Someone" }));

  expect(() => createMarkdownSlides(quote, { file: "slides.md" })).toThrow(
    /slides\.md:1: There's no layout "quote"\. The layouts are default, title/,
  );
  expect(() => createMarkdownSlides("A\n\n---\nlayuot: title\n---\nB")).toThrow(
    'Markdown:3: There\'s no option "layuot"',
  );
});
