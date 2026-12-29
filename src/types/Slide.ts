import { checkListItems } from "../utils/core/checkListItems";
import { defined } from "../utils/core/defined";
import { Color } from "./Color";
import { SlideAnimation } from "./SlideAnimation";
import { SlideLayer } from "./SlideLayer";
import { SlideObject } from "./SlideObject";
import { SlideTransition } from "./SlideTransition";

export interface Slide {
  readonly objects: SlideObject[];
  readonly animations: SlideAnimation[];
  /** What's behind the slide's objects instead of the presentation's `background`. `null` is nothing. */
  readonly background?: SlideLayer | null;
  /** The color behind everything on the slide. Without one, it's the presentation's. */
  readonly backgroundColor?: Color;
  /** What's in front of them instead of the presentation's `foreground`. `null` is nothing. */
  readonly foreground?: SlideLayer | null;
  /**
   * Whether advancing from the previous slide also plays this slide's first build, e.g. because this
   * slide starts out looking the same as the end of the previous one. Later builds aren't affected.
   */
  readonly autoPlayFirstBuild: boolean;
  /**
   * How long the slide is shown in a video, in milliseconds, including its `transition`. After
   * that, its builds play one after another, with no wait between them. Without a duration, a slide
   * in a video lasts as long as its transition and builds do.
   */
  readonly duration: number | null;
  /** A screen-reader description of the slide. */
  readonly description: string | null;
  readonly isAllKey: boolean;
  readonly isEndKey: boolean;
  readonly isStartKey: boolean;
  /** Speaker notes, which can have Markdown. */
  readonly notes: string | null;
  readonly shortcut: string | string[] | null;
  /** Where the slide is written, if that isn't in code, like the line of a Markdown file. */
  readonly source?: { readonly file: string; readonly line: number };
  readonly title: string;
  /**
   * How the slide before leads to this one, like `MatchTransition()`. It plays when advancing to
   * the slide, but not when going back to it or jumping to it. Slides without one use the
   * presentation's `transition`, and `null` shows this slide right away.
   */
  readonly transition?: SlideTransition | null;
}

export function Slide(props: Partial<Slide> | null = null): Slide {
  const name = props?.title ? `the slide "${props.title}"` : "a slide";
  checkListItems(props?.objects ?? [], `the objects of ${name}`, true);
  checkListItems(props?.animations ?? [], `the animations of ${name}`);
  return {
    objects: [],
    animations: [],
    autoPlayFirstBuild: false,
    duration: null,
    description: null,
    isAllKey: false,
    isEndKey: true,
    isStartKey: false,
    notes: null,
    shortcut: null,
    title: "",
    ...defined(props),
  };
}
