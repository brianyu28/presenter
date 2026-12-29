import { Alignment } from "../../../types/Alignment";
import { Anchor } from "../../../types/Anchor";
import { Color } from "../../../types/Color";
import { FontWeight } from "../../../types/FontWeight";
import { NumberFormat } from "../../../types/NumberFormat";
import { SlideObject } from "../../../types/SlideObject";

/** What's in a cell: text, a number, any object, or `null` for nothing. */
export type TableCell = string | number | SlideObject | null;

export interface TableColumn {
  readonly title: string;
  /** The column's width in pixels, which its text wraps to fit. Defaults to as wide as it needs. */
  readonly width?: number;
  /** Defaults to the right for columns of numbers, and to the left for others. */
  readonly alignment?: Alignment;
  /** How to write the column's numbers. */
  readonly format?: NumberFormat | ((value: number) => string);
  /** The color behind the column's cells, not counting its title. A row's own color covers it. */
  readonly backgroundColor?: Color;
  /** The color of text in the column's cells, for rows that don't have their own. */
  readonly color?: Color;
}

export interface TableRow {
  readonly cells: readonly TableCell[];
  /** Matches the row up with itself when the table changes. Defaults to the text in its first cell. */
  readonly key?: string;
  readonly backgroundColor?: Color;
  readonly color?: Color;
}

export interface TableProps {
  /** The titles of the columns, or more about each one. `null` leaves out the header. */
  readonly columns: readonly (string | TableColumn)[] | null;
  /** The rows, each a list of cells, or an object with `cells` and its own colors. */
  readonly rows: readonly (readonly TableCell[] | TableRow)[];

  /**
   * How many rows to show, not counting the header. The rest leave their space empty, and one
   * that's partly shown, like the third when this is 2.5, fades in. `null` shows them all.
   */
  readonly rowsShown: number | null;
  /** How many columns to show, in the same way. */
  readonly columnsShown: number | null;
  /**
   * What to mark with `highlightColor`: text in a row's cells, a row's index, a column's title, or a
   * list of them. A list with both rows and columns marks the cells where they meet.
   */
  readonly highlight: string | number | readonly (string | number)[] | null;
  readonly highlightColor: Color;

  /** The color of text, which the colors below are made from if they're `null`. */
  readonly color: Color;
  /** The color of the header's text and the line under it. */
  readonly mutedColor: Color | null;
  /** The color of the lines between rows and columns. */
  readonly gridColor: Color | null;
  readonly backgroundColor: Color | null;
  /** Defaults to `mutedColor`, or to whichever of black and white is easier to read. */
  readonly headerColor: Color | null;
  readonly headerBackgroundColor: Color | null;
  /** The color behind every second row. */
  readonly stripeColor: Color | null;

  readonly fontFamily: string;
  readonly fontSize: number;
  /** The size of the header's text. `null` is the same as `fontSize`. */
  readonly headerFontSize: number | null;
  readonly headerFontWeight: FontWeight | number;
  /** Space on the left and right of each cell. `null` is half of `fontSize`. */
  readonly paddingX: number | null;
  /** Space above and below each cell. `null` is a third of `fontSize`. */
  readonly paddingY: number | null;
  readonly showRowLines: boolean;
  /** Whether to draw lines between columns. "body" leaves them out of the header. */
  readonly showColumnLines: boolean | "body";
  /** Width of the lines between rows and columns, in pixels. `null` scales with `fontSize`. */
  readonly lineWidth: number | null;
  /**
   * Width of the line under the header, which is only drawn if there's no `headerBackgroundColor`.
   * `null` is 1.5 times as wide as the lines between rows.
   */
  readonly headerLineWidth: number | null;
  /** Width of the line around the table, in pixels. */
  readonly borderWidth: number;
  readonly cornerRadius: number;

  readonly x: number;
  readonly y: number;
  /** The table's width, which its text wraps to fit. `null` is as wide as the table needs. */
  readonly width: number | null;
  /** The point of the table that's at `x` and `y`. */
  readonly anchor: Anchor;
}
