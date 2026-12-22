import type { Grid } from "../objects/Grid";
import { Row } from "../objects/Row";
import { Stack } from "../objects/Stack";
import { Text } from "../objects/Text";
import { Alignment } from "../types/Alignment";
import { Anchor } from "../types/Anchor";
import { FontWeight } from "../types/FontWeight";
import { Size } from "../types/Size";
import { SlideObject } from "../types/SlideObject";
import { VerticalAlignment } from "../types/VerticalAlignment";
import {
  MarkdownLayout,
  MarkdownLayoutProps,
  MarkdownRegion,
  MarkdownTextOptions,
} from "./types/SlideTheme";

export const LAYOUTS = {
  default: (props) => ({
    objects: [createTitledStack(props, props.regions.main({ width: getFrame(props.size).width }))],
  }),

  title: (props) => createMiddleSlide(props, Alignment.CENTER, 0.13),
  section: (props) => createMiddleSlide(props, Alignment.LEFT, 0.11),

  "two-columns": (props) => {
    const { regions, size } = props;
    const { gap } = getFrame(size);
    const width = (getFrame(size).width - gap) / 2;
    const columns = [regions["left"] ?? regions.main, regions["right"]].map(
      (region: MarkdownRegion | undefined) => region?.({ width }) ?? null,
    );
    const row = Row(columns, {
      cellWidth: width,
      gap,
      alignX: Alignment.LEFT,
      alignY: VerticalAlignment.TOP,
    });
    return { objects: [createTitledStack(props, row)] };
  },

  image: (props) => {
    const { regions, size } = props;
    const { width } = getFrame(size);
    const main = regions.main({
      width,
      alignment: Alignment.CENTER,
      imageHeight: size.height * (props.title === null ? 0.8 : 0.65),
    });
    return { objects: [createTitledStack(props, main)] };
  },

  blank: ({ regions, size }) => {
    const { x, y, width } = getFrame(size);
    return { objects: [regions.main({ x, y, width })] };
  },
} satisfies Record<string, MarkdownLayout>;

/** The part of a slide inside its margins, and the space between what's in it. */
function getFrame({ width, height }: Size) {
  const x = width / 16;
  return { x, y: height / 12, width: width - 2 * x, gap: height / 18 };
}

/** Puts content under the slide's title, however many lines that has, or at the top without one. */
function createTitledStack(props: MarkdownLayoutProps, content: SlideObject): SlideObject {
  const { x, y, width, gap } = getFrame(props.size);
  const title = createTitle(props, 0.085, { width });
  return Stack(title === null ? [content] : [title, content], {
    x,
    y,
    gap,
    alignX: Alignment.LEFT,
    alignY: VerticalAlignment.TOP,
  });
}

/** Makes a slide with a large title and what's under it halfway down. */
function createMiddleSlide(props: MarkdownLayoutProps, alignment: Alignment, scale: number) {
  const { regions, size } = props;
  const { x, width, gap } = getFrame(size);
  const title = createTitle(props, scale, { alignment, width });
  const main = regions.main({ alignment, width }) as Grid;
  // Without anything under it, the title is halfway down on its own
  const content = main.items.length > 0 ? [main] : [];
  return {
    objects: [
      Stack(title === null ? content : [title, ...content], {
        x,
        y: size.height / 2,
        anchor: Anchor.LEFT,
        gap,
        alignX: alignment,
      }),
    ],
  };
}

/** Makes the title, with a key so that `MatchTransition` moves it to the next slide's. */
function createTitle(
  { size, theme, title }: MarkdownLayoutProps,
  scale: number,
  props: MarkdownTextOptions & { readonly width: number },
): Text | null {
  return title === null
    ? null
    : Text(title, {
        ...theme.text,
        fontSize: size.height * scale,
        fontWeight: FontWeight.BOLD,
        ...theme.title,
        ...props,
        key: "title",
      });
}
