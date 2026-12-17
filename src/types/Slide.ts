import { SlideAnimation } from "./SlideAnimation";
import { SlideObject } from "./SlideObject";
import { SlideWebExtra } from "./SlideWebExtra";

export interface Slide {
  readonly objects: SlideObject[];
  readonly animations: SlideAnimation[];
  readonly extras: SlideWebExtra[];
  /**
   * Whether advancing from the previous slide also plays this slide's first build, e.g. because this
   * slide starts out looking the same as the end of the previous one. Later builds aren't affected.
   */
  readonly autoPlayFirstBuild: boolean;
  /**
   * How long the slide is shown in a video, in milliseconds, from when its first build starts. Its
   * builds play one after another, with no wait between them. Without a duration, a slide in a
   * video lasts as long as its builds do.
   */
  readonly duration: number | null;
  /** A screen-reader description of the slide. */
  readonly description: string | null;
  readonly isAllKey: boolean;
  readonly isEndKey: boolean;
  readonly isStartKey: boolean;
  readonly notes: string | null;
  readonly shortcut: string | string[] | null;
  readonly title: string;
}

export function Slide(props: Partial<Slide> | null = null): Slide {
  return {
    objects: [],
    animations: [],
    extras: [],
    autoPlayFirstBuild: false,
    duration: null,
    description: null,
    isAllKey: false,
    isEndKey: true,
    isStartKey: false,
    notes: null,
    shortcut: null,
    title: "",
    ...props,
  };
}
