import type { Equation, EquationProps } from "../equation/Equation";
import { Grid } from "../objects/Grid";
import { getPlainText } from "../text/getPlainText";
import { Pause } from "../types/Pause";
import { Size } from "../types/Size";
import { Slide } from "../types/Slide";
import { UnitSlideAnimation } from "../types/SlideAnimation";
import { SlideObject } from "../types/SlideObject";
import { warnOnce } from "../utils/core/warnOnce";
import { getObjectChildren } from "../utils/presentation/getObjectChildren";
import { extendSlide } from "../utils/slide/extendSlide";
import { createRegion } from "./createRegion";
import { OverflowCheck } from "./objects";
import { parseMarkdown } from "./parseMarkdown";
import { parseMarkdownSlides } from "./parseMarkdownSlides";
import { getSlideOptions } from "./slideOptions";
import { MarkdownSlide } from "./types/MarkdownSlide";
import {
  MarkdownCodeFactory,
  MarkdownRegion,
  MarkdownRegions,
  SlideTheme,
} from "./types/SlideTheme";

export interface MarkdownSlidesProps {
  /** The Markdown's file, for warnings and errors. */
  readonly file?: string;
  readonly theme?: SlideTheme;
  /** Each image that the Markdown uses, by its path there. */
  readonly images?: Readonly<Record<string, MarkdownImage>>;
  /** `Code` from "presenter-code", which only Markdown with code needs. */
  readonly Code?: MarkdownCodeFactory;
  /** `Equation` from "presenter/equation", which only Markdown with equations needs. */
  readonly Equation?: (latex: string, props: EquationProps) => Equation;
}

/** Where to load an image from, and its size, whose units don't matter. */
export interface MarkdownImage {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

/**
 * Makes slides from Markdown, such as a file that's imported with `?raw`. Importing a Markdown file
 * without `?raw` does this too, and Presenter.js's Vite plugin finds its images and highlights its
 * code along the way.
 */
export function createMarkdownSlides(source: string, props?: MarkdownSlidesProps): Slide[];
// The Vite plugin parses slides ahead of time. Only it can pass them, since their format can change.
export function createMarkdownSlides(
  source: string | readonly MarkdownSlide[],
  props: MarkdownSlidesProps = {},
): Slide[] {
  const { file = "Markdown" } = props;
  const slides = typeof source === "string" ? parseMarkdownSlides(source, file) : source;
  return slides.map((slide) => createSlide(slide, file, props));
}

function createSlide(source: MarkdownSlide, file: string, props: MarkdownSlidesProps): Slide {
  const { theme = {} } = props;
  const { notes, options } = source;
  const location = `${file}:${source.line}`;
  const { layout, props: slideProps } = getSlideOptions(source, file, theme.layouts);
  const size = theme.size ?? Size({ width: 3840, height: 2160 });
  // Code in a title keeps the size that the layout gives the title
  const titleTheme = { ...theme.markdown, code: { ...theme.markdown?.code, scale: 1 } };
  const title =
    source.title === null
      ? null
      : parseMarkdown(source.title, { isInline: true, theme: titleTheme });

  const builds: UnitSlideAnimation[][] = notes.slice(1).map(() => []);
  const unplaced = new Set<string>();
  /** The object for each region, and how wide it should be. */
  const placed = new Map<Grid, number>();
  const regions = Object.entries(source.regions).map(([name, blocks]) => {
    if (blocks.length > 0) {
      unplaced.add(name);
    }
    const region: MarkdownRegion = (regionProps) => {
      const object = createRegion(blocks, regionProps, { ...props, builds, location, size, theme });
      unplaced.delete(name);
      placed.set(object, regionProps.width);
      return object;
    };
    return [name, region] as const;
  });
  const { objects, ...layoutSlide } = layout({
    title,
    regions: Object.fromEntries(regions) as unknown as MarkdownRegions,
    options,
    theme,
    size,
  });
  for (const name of unplaced) {
    const layoutName = options["layout"] ?? "default";
    warnOnce(`${location}: The "${layoutName}" layout doesn't show the region "${name}".`);
  }

  const slideObjects = objects.filter((object) => object != null);
  const hasRegion = (object: SlideObject): boolean =>
    placed.has(object as Grid) || getObjectChildren(object).some(hasRegion);
  const content = slideObjects.filter(hasRegion);
  return extendSlide(Slide({ ...layoutSlide, objects: slideObjects }), {
    title: title === null ? "" : getPlainText(title),
    ...slideProps,
    source: { file, line: source.line },
    notes: notes[0] ?? null,
    objects: [
      OverflowCheck({ getContent: () => ({ objects: content, regions: placed }), location }),
    ],
    animations: builds.map((animations, index) => {
      // A build can only change the notes
      const [first = Pause(0), ...others] = animations;
      return [{ ...first, notes: notes[index + 1] ?? null }, ...others];
    }),
  });
}
