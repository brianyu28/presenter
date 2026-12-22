import { lexer, type Tokens } from "marked";

import { FadeIn } from "../animations/FadeIn";
import { Grid } from "../objects/Grid";
import { Image } from "../objects/Image";
import { Stack } from "../objects/Stack";
import { Table, TableCell } from "../objects/Table";
import { Text } from "../objects/Text";
import { Alignment } from "../types/Alignment";
import { Animate } from "../types/Animate";
import { Color } from "../types/Color";
import { Easing } from "../types/Easing";
import { Size } from "../types/Size";
import { UnitSlideAnimation } from "../types/SlideAnimation";
import { SlideObject } from "../types/SlideObject";
import { DEFAULT_TEXT_STYLE, TextStyle } from "../types/TextStyle";
import { VerticalAlignment } from "../types/VerticalAlignment";
import type { MarkdownSlidesProps } from "./createMarkdownSlides";
import { Markdown } from "./Markdown";
import { FittedEquation } from "./objects";
import { parseMarkdown } from "./parseMarkdown";
import {
  MarkdownBlock,
  MarkdownCodeBlock,
  MarkdownCodeVersion,
  MarkdownEquationBlock,
  MarkdownTextBlock,
} from "./types/MarkdownSlide";
import { MarkdownRegionProps, MarkdownStyledLines, SlideTheme } from "./types/SlideTheme";
import { getPlainText } from "./utils/getPlainText";

export interface RegionContext extends MarkdownSlidesProps {
  /** The animations of each of the slide's builds, which this adds to. */
  readonly builds: readonly UnitSlideAnimation[][];
  /** Where the slide is written, for errors. */
  readonly location: string;
  readonly size: Size;
  readonly theme: SlideTheme;
}

/** How long text and objects take to fade in, in milliseconds. */
const FADE_DURATION = 500;

/** Sizes of a character of most monospace fonts, and of a code block's padding, in font sizes. */
const CODE_CHARACTER_WIDTH = 0.61;
const CODE_PADDING = 0.6;

/** Makes the object for a region of a slide, and adds its animations to the slide's builds. */
export function createRegion(
  blocks: readonly MarkdownBlock[],
  { x = 0, y = 0, anchor, width, imageHeight, ...regionText }: MarkdownRegionProps,
  context: RegionContext,
): Grid {
  const { builds, location, size, theme } = context;
  const text = { fontSize: size.height / 20, ...theme.text, ...regionText };
  const { alignment = Alignment.LEFT, fontSize } = text;

  return Stack(blocks.map(createObject), {
    x,
    y,
    ...(anchor === undefined ? {} : { anchor }),
    cellWidth: width,
    gap: fontSize * 0.6,
    alignX: alignment,
    alignY: VerticalAlignment.TOP,
  });

  function createObject(block: MarkdownBlock): SlideObject {
    switch (block.type) {
      case "text":
        return createText(block);
      case "image":
        return fadeIn(createImage(block.path, block.description), block.build);
      case "table":
        return fadeIn(createTable(block.source), block.build);
      case "code":
        return createCode(block);
      case "equation":
        return createEquation(block);
    }
  }

  /** Hides an object until a build, unless it's there from the start. */
  function fadeIn<T extends SlideObject>(object: T, build: number): T {
    if (build === 0) {
      return object;
    }
    const hidden = { ...object, opacity: 0 };
    // Fading in doesn't wait for anything else in the build, like code that's being typed
    builds[build - 1]!.unshift(FadeIn(hidden, FADE_DURATION));
    return hidden;
  }

  function createText({ source, steps }: MarkdownTextBlock): SlideObject {
    const isWhole = steps.length === 1 && steps[0]!.build === 0;
    const object = Markdown(source, {
      ...text,
      theme: theme.markdown,
      width,
      paragraphs: isWhole ? null : steps[0]!.build === 0 ? steps[0]!.paragraphs : 0,
    });
    for (const { build, paragraphs } of steps) {
      if (build > 0) {
        const params = { duration: FADE_DURATION, easing: Easing.CUBIC };
        builds[build - 1]!.unshift(Animate(object, { paragraphs }, params));
      }
    }
    return object;
  }

  function createImage(path: string, description: string): Image {
    const image = context.images?.[path];
    if (image === undefined) {
      throw new Error(`${location}: The size of ${path} isn't known. Add it to \`images\`.`);
    }
    const scale = Math.min(width / image.width, (imageHeight ?? size.height * 0.55) / image.height);
    return Image({
      imagePath: image.url,
      width: image.width * scale,
      height: image.height * scale,
      description: description === "" ? null : description,
    });
  }

  function createTable(source: string): SlideObject {
    const { header, rows } = lexer(source)[0] as Tokens.Table;
    const { color, fontFamily } = text;
    const cellStyle = {
      fontSize: theme.table?.fontSize ?? fontSize,
      color: theme.table?.color ?? color ?? DEFAULT_TEXT_STYLE.color,
      fontFamily: theme.table?.fontFamily ?? fontFamily ?? DEFAULT_TEXT_STYLE.fontFamily,
    };
    return Table({
      width,
      ...theme.table,
      ...cellStyle,
      columns: header.map(({ align, text: title }) => ({
        title: getPlainCell(title),
        ...(align === null ? {} : { alignment: ALIGNMENTS[align] }),
      })),
      rows: rows.map((row) => row.map((cell) => createCell(cell, cellStyle))),
    });
  }

  /** Cells are plain text if they can be, so that the table can wrap them to fit. */
  function createCell(
    { text: source, tokens }: Tokens.TableCell,
    style: Partial<TextStyle>,
  ): TableCell {
    return tokens.every(({ type }) => type === "text" || type === "escape")
      ? getPlainCell(source)
      : Text(parseMarkdown(source, { ...style, isInline: true, theme: theme.markdown }), style);
  }

  function createCode({ versions }: MarkdownCodeBlock): SlideObject {
    const Code = theme.Code ?? context.Code;
    const [first, ...changes] = versions;
    if (Code === undefined) {
      if (changes.length > 0) {
        throw new Error(`${location}: Changing code needs \`Code\` from "presenter-code".`);
      }
      const fence = "`".repeat(20);
      const steps = [{ build: first.build, paragraphs: 1 }];
      return createText({ type: "text", source: `${fence}\n${first.code}\n${fence}`, steps });
    }

    const columns = Math.max(
      ...versions.flatMap(({ code }) => code.split("\n").map((line) => line.length)),
    );
    const block = Code(getCodeSource(first), {
      // The block has room for every version, so it doesn't need to change size
      fit: changes.map(getCodeSource),
      grow: false,
      fontSize: Math.min(
        fontSize * 0.8,
        width / (columns * CODE_CHARACTER_WIDTH + 2 * CODE_PADDING),
      ),
      opacity: first.build === 0 ? 1 : 0,
    });
    if (first.build > 0) {
      builds[first.build - 1]!.unshift(FadeIn(block.group, FADE_DURATION));
    }
    for (const version of changes) {
      builds[version.build - 1]!.push(...block.to(getCodeSource(version)));
    }
    return block.group;
  }

  function createEquation({ versions }: MarkdownEquationBlock): SlideObject {
    const { Equation } = context;
    if (Equation === undefined) {
      throw new Error(`${location}: Equations need \`Equation\` from "presenter/equation".`);
    }
    const [first, ...changes] = versions;
    const { color } = text;
    const equation = Equation(first.latex, { fontSize, ...(color === undefined ? {} : { color }) });
    for (const { build, latex } of changes) {
      builds[build - 1]!.push(Animate(equation, { latex }));
    }
    const fitted = FittedEquation({
      equation,
      versions: versions.map(({ latex }) => latex),
      maxWidth: width,
      alignment,
    });
    return fadeIn(fitted, first.build);
  }
}

const ALIGNMENTS = {
  left: Alignment.LEFT,
  center: Alignment.CENTER,
  right: Alignment.RIGHT,
} as const;

/** Returns a table cell's text without any styles. */
function getPlainCell(source: string): string {
  return getPlainText(parseMarkdown(source, { isInline: true }));
}

/** Returns code with the colors that it was given ahead of time, if it was. */
function getCodeSource({ code, lines }: MarkdownCodeVersion): string | MarkdownStyledLines {
  return (
    lines?.map((line) =>
      line.flatMap(([text, hex]) => {
        const color = Color(hex);
        return Array.from(text, (char) => ({ char, color }));
      }),
    ) ?? code
  );
}
