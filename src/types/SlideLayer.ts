import { SlideObject } from "./SlideObject";

export interface SlideLayerInfo {
  /** Which slide it is, where the first one is 1. In a `link`, slides are counted from 0. */
  readonly slideNumber: number;
  /** How many slides the presentation has. */
  readonly slideCount: number;
}

/** Objects behind or in front of a slide's own, or a function that makes them for each slide. */
export type SlideLayer =
  readonly SlideObject[] | ((info: SlideLayerInfo) => readonly SlideObject[]);
