import { LiveProps } from "../live/values/LiveValue";
import { SlideObject } from "../types/SlideObject";
import { Grid, GridProps } from "./Grid";

/** The options of a `Grid` that `Row` and `Stack` keep, with a `gap` in place of `gapX` and `gapY`. */
export type StackProps = LiveProps<
  Omit<GridProps, "items" | "cols" | "gapX" | "gapY"> & Omit<SlideObject, "objectType">
> & {
  /** Pixels between items. */
  readonly gap?: number;
};

/**
 * Lays out objects from top to bottom. It returns a `Grid` with one column, so to animate the space
 * between items, animate `gapY`.
 */
export function Stack(items: GridProps["items"], { gap = 0, ...props }: StackProps = {}): Grid {
  return Grid({ ...props, items, cols: 1, gapY: gap });
}
