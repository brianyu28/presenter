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
