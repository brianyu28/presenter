import { MatchTransition } from "../transitions/MatchTransition";
import { Slide } from "../types/Slide";
import { LAYOUTS } from "./layouts";
import { MarkdownSlide } from "./types/MarkdownSlide";
import { MarkdownLayout, SlideTheme } from "./types/SlideTheme";

/** What each option of a slide in Markdown does to the slide. */
const SLIDE_OPTIONS: Readonly<Record<string, (value: string) => Partial<Slide>>> = {
  title: (title) => ({ title }),
  shortcut: (shortcut) => ({ shortcut }),
  description: (description) => ({ description }),
  duration: (value) => {
    const duration = Number(value);
    return value !== "" && duration >= 0 ? { duration } : fail("a number of milliseconds");
  },
  // Which of the slide's builds are exported
  export: (value) =>
    choose(value, {
      all: { isAllKey: true },
      start: { isStartKey: true, isEndKey: false },
      end: { isEndKey: true },
    }),
  transition: (value) =>
    choose(value, { match: { transition: MatchTransition() }, none: { transition: null } }),
  // Turns off the presentation's own. Other values can be for a layout that isn't built in.
  background: (value) => choose(value, { none: { background: null } }),
  foreground: (value) => choose(value, { none: { foreground: null } }),
  builds: (value) => choose(value, { items: {} }),
  layout: () => ({}),
};

function choose<T>(value: string, choices: Record<string, T>): T {
  return Object.hasOwn(choices, value) ? choices[value]! : fail(Object.keys(choices).join(" or "));
}

function fail(expected: string): never {
  throw new Error(`should be ${expected}`);
}

/**
 * Returns a slide's layout, and the options of `Slide` that its Markdown sets. Throws an error for
 * any that don't exist, except that options are passed along to layouts that aren't built in.
 */
export function getSlideOptions(
  { line, options }: MarkdownSlide,
  file: string,
  layouts: SlideTheme["layouts"] = {},
): { layout: MarkdownLayout; props: Partial<Slide> } {
  const { layout: name = "default" } = options;
  const allLayouts: Readonly<Record<string, MarkdownLayout>> = { ...LAYOUTS, ...layouts };
  const layout = Object.hasOwn(allLayouts, name) ? allLayouts[name] : undefined;
  if (layout === undefined) {
    const names = Object.keys(allLayouts).join(", ");
    throw new Error(`${file}:${line}: There's no layout "${name}". The layouts are ${names}.`);
  }

  const props = Object.entries(options).map(([key, value]) => {
    const isLayer = (key === "background" || key === "foreground") && value !== "none";
    if (Object.hasOwn(layouts, name) && (isLayer || !Object.hasOwn(SLIDE_OPTIONS, key))) {
      return {};
    }
    if (!Object.hasOwn(SLIDE_OPTIONS, key)) {
      const keys = Object.keys(SLIDE_OPTIONS).join(", ");
      throw new Error(`${file}:${line}: There's no option "${key}". The options are ${keys}.`);
    }
    try {
      return SLIDE_OPTIONS[key]!(value);
    } catch (error) {
      throw new Error(`${file}:${line}: \`${key}\` ${(error as Error).message}, not "${value}".`);
    }
  });
  return { layout, props: Object.assign({}, ...props) };
}
