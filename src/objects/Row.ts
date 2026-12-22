import { Grid, GridProps } from "./Grid";
import { StackProps } from "./Stack";

/**
 * Lays out objects from left to right. It returns a `Grid` with one row, so to animate the space
 * between items, animate `gapX`.
 */
export function Row(items: GridProps["items"], { gap = 0, ...props }: StackProps = {}): Grid {
  return Grid({ ...props, items, cols: null, gapX: gap });
}
